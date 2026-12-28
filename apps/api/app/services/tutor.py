from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.languages import LANGUAGE_BY_CODE
from app.models import (
    Document,
    Message,
    Node,
    SarvamSession,
    User,
    Workspace,
    WorkspaceEvent,
    utcnow,
)
from app.services.citations import dedupe_citations, normalize_citations
from app.services.sarvam import SarvamService

logger = logging.getLogger(__name__)

SESSION_RESTARTED_MESSAGE = (
    "New source added. The chat has been restarted to use it. "
    "Your map and chat history are still here."
)

MAX_SEED_CHARS = 6000
MAX_MAP_OUTLINE_CHARS = 3000
RECENT_MESSAGE_LIMIT = 8
MAX_SEED_HOOK_CHARS = 160
MAX_SEED_MESSAGE_CHARS = 300

CITE_MARKER_RE = re.compile(r"[ \t]*\[cite:[^\]]*\]")
CITE_ID_RE = re.compile(r"\[cite:([^\]]+)\]")


def strip_cite_markers(text: str) -> str:
    """Remove ``[cite:<id>]`` markers and tidy the whitespace they leave."""
    if not text:
        return ""
    cleaned = CITE_MARKER_RE.sub("", text)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r" +([.,;:!?])", r"\1", cleaned)
    return cleaned.strip()


def remove_unknown_cite_markers(text: str, known_ids: set[str]) -> str:
    """Drop markers whose cite id is not in ``known_ids`` and tidy whitespace."""
    if not text:
        return ""

    def replace(match: re.Match[str]) -> str:
        cite_id = match.group(1).strip()
        return match.group(0) if cite_id in known_ids else ""

    cleaned = re.sub(r"[ \t]*\[cite:([^\]]*)\]", replace, text)
    cleaned = re.sub(r"[ \t]*\[cite:[^\]]*$", "", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r" +([.,;:!?])", r"\1", cleaned)
    return cleaned.strip()


def extract_cite_ids(text: str) -> list[str]:
    if not text:
        return []
    return [match.strip() for match in CITE_ID_RE.findall(text) if match.strip()]


class CiteMarkerPassThrough:
    """Streaming-safe pass-through for ``[cite:<id>]`` markers.

    Markers can be split across ``text-delta`` events, so a potential marker
    prefix is held back until it is either completed or ruled out. Complete
    markers are emitted unchanged; an incomplete marker is dropped at flush.
    """

    def __init__(self) -> None:
        self.buffer = ""

    def feed(self, text: str) -> str:
        self.buffer += text
        output: list[str] = []
        index = 0
        length = len(self.buffer)
        while index < length:
            char = self.buffer[index]
            if char != "[":
                output.append(char)
                index += 1
                continue
            rest = self.buffer[index:]
            if rest.startswith("[cite:"):
                end = rest.find("]")
                if end == -1:
                    break
                output.append(rest[: end + 1])
                index += end + 1
                continue
            if "[cite:".startswith(rest):
                break
            output.append(char)
            index += 1
        self.buffer = self.buffer[index:]
        return "".join(output)

    def flush(self) -> str:
        remaining = self.buffer
        self.buffer = ""
        if not remaining:
            return ""
        if remaining.startswith("[cite:") or "[cite:".startswith(remaining):
            return ""
        return remaining


def _as_dict_list(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _language_label(workspace: Workspace) -> str:
    language = LANGUAGE_BY_CODE.get(workspace.language_code)
    if language is None:
        return workspace.language_code
    return f"{language.name} ({language.code})"


def get_active_tutor_session(db: Session, workspace: Workspace) -> SarvamSession | None:
    return db.scalars(
        select(SarvamSession)
        .where(
            SarvamSession.workspace_id == workspace.id,
            SarvamSession.status == "active",
        )
        .order_by(SarvamSession.created_at.desc())
    ).first()


def create_tutor_session(
    db: Session,
    workspace: Workspace,
    user: User,
    sarvam: SarvamService,
    *,
    seed_summary: str | None = None,
) -> SarvamSession:
    if not workspace.tutor_agent_id:
        raise ValueError("Workspace has no tutor agent provisioned")
    session_id = sarvam.create_tutor_session(
        agent_id=workspace.tutor_agent_id,
        title=workspace.title,
        end_user_id=str(user.id),
        metadata={"workspace_id": str(workspace.id), "role": "tutor"},
        idempotency_key=(
            f"anveshan-tutor-{workspace.id}-epoch-{workspace.session_epoch}"
        ),
    )
    session = SarvamSession(
        workspace_id=workspace.id,
        role="tutor",
        session_id=session_id,
        agent_version=workspace.tutor_version,
        status="active",
        seed_summary=seed_summary,
    )
    db.add(session)
    workspace.updated_at = utcnow()
    db.commit()
    db.refresh(session)
    return session


def retire_tutor_session(
    db: Session, workspace: Workspace, reason: str
) -> SarvamSession | None:
    session = get_active_tutor_session(db, workspace)
    now = utcnow()
    if session is not None:
        session.status = "retired"
        session.retired_reason = reason[:200]
        session.retired_at = now
    workspace.session_epoch = (workspace.session_epoch or 1) + 1
    workspace.updated_at = now
    db.commit()
    if session is not None:
        db.refresh(session)
    return session


def _truncate(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip() + "…"


def build_map_outline(
    nodes: list[Node], *, max_nodes: int = 60, max_chars: int = MAX_MAP_OUTLINE_CHARS
) -> list[str]:
    """Build compact outline lines (titles, hierarchy, hooks/summaries, explored)."""
    lines: list[str] = []
    for node in nodes[:max_nodes]:
        indent = "  " * min(node.depth, 5)
        text = " ".join((node.summary or node.hook or "").split())
        text = _truncate(text, MAX_SEED_HOOK_CHARS)
        explored = " (explored)" if node.explored_at else ""
        if text:
            lines.append(f"{indent}- {node.title}{explored}: {text}")
        else:
            lines.append(f"{indent}- {node.title}{explored}")
    if not lines:
        return []
    outline = "\n".join(lines)
    if len(outline) > max_chars:
        outline = outline[: max_chars - 1].rstrip() + "…"
    return outline.splitlines()


def build_seed_summary(db: Session, workspace: Workspace) -> str:
    """Build a compact context block for a restarted tutor session."""
    lines: list[str] = [
        "[Context from the previous tutor session — do not repeat this block to the user]",
        f"Workspace: {workspace.title}",
        f"Mode: {workspace.mode}",
        f"Language: {_language_label(workspace)}",
    ]

    nodes = list(
        db.scalars(
            select(Node)
            .where(Node.workspace_id == workspace.id)
            .order_by(Node.depth, Node.sort_order, Node.created_at)
        ).all()
    )
    if nodes:
        lines.append("Map outline:")
        lines.extend(build_map_outline(nodes))

    recent = list(
        db.scalars(
            select(Message)
            .where(Message.workspace_id == workspace.id)
            .order_by(Message.created_at.desc())
            .limit(RECENT_MESSAGE_LIMIT)
        ).all()
    )
    recent.reverse()
    if recent:
        lines.append("Recent conversation:")
        for message in recent:
            content = " ".join(strip_cite_markers(message.content or "").split())
            content = _truncate(content, MAX_SEED_MESSAGE_CHARS)
            role = (
                "User"
                if message.role == "user"
                else "Assistant"
                if message.role == "assistant"
                else "System"
            )
            lines.append(f"{role}: {content}")
        if recent[-1].role == "user":
            open_question = " ".join(
                strip_cite_markers(recent[-1].content or "").split()
            )
            if open_question:
                lines.append(
                    f"Open user question: {_truncate(open_question, MAX_SEED_MESSAGE_CHARS)}"
                )

    lines.append("[End of previous-session context]")
    summary = "\n".join(lines)
    if len(summary) > MAX_SEED_CHARS:
        summary = summary[: MAX_SEED_CHARS - 1].rstrip() + "…"
    return summary


def restart_tutor_session(
    db: Session,
    workspace: Workspace,
    user: User,
    sarvam: SarvamService,
    reason: str = "source_added",
) -> SarvamSession:
    retire_tutor_session(db, workspace, reason)
    seed_summary = build_seed_summary(db, workspace)
    new_session = create_tutor_session(
        db, workspace, user, sarvam, seed_summary=seed_summary
    )
    db.add(
        WorkspaceEvent(
            workspace_id=workspace.id,
            type="session_restarted",
            message=SESSION_RESTARTED_MESSAGE,
        )
    )
    workspace.updated_at = utcnow()
    db.commit()
    return new_session


def ensure_tutor_session(
    db: Session,
    workspace: Workspace,
    user: User,
    sarvam: SarvamService,
) -> SarvamSession:
    session = get_active_tutor_session(db, workspace)
    if session is not None:
        return session
    has_messages = (
        db.scalars(
            select(Message.id).where(Message.workspace_id == workspace.id).limit(1)
        ).first()
        is not None
    )
    seed_summary = build_seed_summary(db, workspace) if has_messages else None
    return create_tutor_session(
        db, workspace, user, sarvam, seed_summary=seed_summary
    )


def load_ancestors(db: Session, node: Node) -> list[Node]:
    ancestors: list[Node] = []
    seen: set[Any] = {node.id}
    parent_id = node.parent_id
    while parent_id is not None and parent_id not in seen:
        seen.add(parent_id)
        parent = db.get(Node, parent_id)
        if parent is None:
            break
        ancestors.append(parent)
        parent_id = parent.parent_id
    ancestors.reverse()
    return ancestors


def build_tutor_prompt(
    workspace: Workspace,
    node: Node | None,
    ancestors: list[Node],
    message: str,
    *,
    nodes: list[Node] | None = None,
    documents: list[Document] | None = None,
    seed_summary: str | None = None,
) -> str:
    language_label = _language_label(workspace)
    lines: list[str] = [
        "You are the Anveshan tutor for this learning workspace.",
        "",
        f"Workspace title: {workspace.title}",
        f"Mode: {workspace.mode}",
        f"Target language: {language_label}",
    ]
    if workspace.description:
        lines.append(f"Workspace request: {workspace.description}")

    if documents:
        ready_documents = [
            document.filename
            for document in documents
            if document.filename and document.status == "ready"
        ]
        if ready_documents:
            lines.extend(["", "Documents in this workspace:"])
            lines.extend(f"- {filename}" for filename in ready_documents)

    if nodes:
        outline = build_map_outline(nodes)
        if outline:
            lines.extend(["", "Current map outline:"])
            lines.extend(outline)

    if node is not None:
        path = [ancestor.title for ancestor in ancestors]
        if not path or path[-1] != node.title:
            path.append(node.title)
        lines.extend(
            [
                "",
                "Selected node context:",
                f"- Title: {node.title}",
                f"- Hook: {node.hook}",
                f"- Path: {' → '.join(path)}",
            ]
        )
        if node.explanation:
            explanation = _truncate(node.explanation.strip(), 1500)
            lines.append(f"- Explanation: {explanation}")
        if node.key_points:
            lines.append(f"- Key points: {'; '.join(node.key_points[:5])}")

    if workspace.mode == "document":
        lines.append(
            "Use only the attached document(s) and the knowledge base. Do not use web search."
        )
    elif workspace.mode == "web":
        lines.append(
            "Use web search where useful and cite the web sources you rely on."
        )
    else:
        lines.append(
            "Use both the attached document(s) and web search where useful."
        )

    lines.extend(
        [
            "",
            "Instructions:",
            "- Answer conversationally and concisely.",
            "- Cite only claims that depend on a source, using the [cite:<id>] markers supplied by your sources.",
            "- Place the marker immediately after the supported sentence.",
            "- Use one marker per supported sentence or paragraph; do not repeat the same marker on every sentence.",
            "- Aim for 1–3 citations per answer; use more only when genuinely needed.",
            "- Do not cite common knowledge.",
            "- Do not add a separate Sources list.",
            "- Do not change or propose changes to the mind map; this is a chat answer only.",
            f"- Respond only in {language_label}. Do not add English meta commentary.",
            "",
            f"User question: {message}",
        ]
    )

    if seed_summary:
        lines = [seed_summary, "", *lines]
    return "\n".join(lines)


def _load_session_citation_map(
    db: Session, workspace: Workspace
) -> dict[str, dict[str, Any]]:
    messages = list(
        db.scalars(
            select(Message)
            .where(
                Message.workspace_id == workspace.id,
                Message.role == "assistant",
            )
            .order_by(Message.created_at)
        ).all()
    )
    citation_map: dict[str, dict[str, Any]] = {}
    for message in messages:
        for citation in message.citations or []:
            if not isinstance(citation, dict):
                continue
            cite_id = citation.get("cite_id")
            if isinstance(cite_id, str) and cite_id.strip():
                citation_map.setdefault(cite_id.strip(), citation)
    return citation_map


def _sse_event(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def stream_tutor_response(
    *,
    bind: Any,
    workspace_id: Any,
    session_id: str,
    prompt: str,
    node_id: Any | None,
    sarvam: SarvamService,
) -> Iterator[str]:
    """Stream a tutor turn to the browser as SSE and persist the final message."""
    db = Session(bind=bind, autoflush=False, autocommit=False, expire_on_commit=False)
    pass_through = CiteMarkerPassThrough()
    raw_text_parts: list[str] = []
    turn_raw_citations: list[dict[str, Any]] = []
    error_message: str | None = None
    finished = False

    try:
        try:
            with sarvam.stream_turn(session_id, prompt) as stream:
                for event in stream:
                    payload = dict(event) if not isinstance(event, dict) else event
                    kind = payload.get("type")
                    data = payload.get("data")
                    if not isinstance(data, dict):
                        data = {}
                    if kind == "text-delta":
                        delta = payload.get("delta")
                        if delta is None:
                            delta = data.get("text") or payload.get("text") or ""
                        delta = str(delta)
                        if not delta:
                            continue
                        raw_text_parts.append(delta)
                        display = pass_through.feed(delta)
                        if display:
                            yield _sse_event("delta", {"text": display})
                    elif kind == "data-citations":
                        turn_raw_citations.extend(_as_dict_list(data.get("citations")))
                    elif kind == "error":
                        error_message = str(
                            payload.get("errorText")
                            or payload.get("message")
                            or data.get("message")
                            or "Tutor turn failed"
                        )
                        break
                    elif kind == "finish":
                        finished = True
        except GeneratorExit:
            logger.info(
                "Client disconnected during tutor stream for workspace %s",
                workspace_id,
            )
            return
        except Exception as exc:  # noqa: BLE001 - surfaced to the client as SSE error
            logger.exception("Tutor stream failed for workspace %s", workspace_id)
            error_message = str(exc) or "Tutor turn failed"

        if error_message is not None:
            yield _sse_event("error", {"message": error_message})
            return
        if not finished:
            yield _sse_event(
                "error", {"message": "Tutor turn ended before completion"}
            )
            return

        tail = pass_through.flush()
        if tail:
            yield _sse_event("delta", {"text": tail})

        raw_text = "".join(raw_text_parts)
        if not strip_cite_markers(raw_text).strip():
            yield _sse_event("error", {"message": "Tutor returned an empty response"})
            return

        workspace = db.get(Workspace, workspace_id)
        if workspace is None:
            yield _sse_event("error", {"message": "Workspace not found"})
            return
        documents = list(
            db.scalars(
                select(Document)
                .where(Document.workspace_id == workspace_id)
                .order_by(Document.created_at)
            ).all()
        )
        citation_map = _load_session_citation_map(db, workspace)
        normalized_turn = normalize_citations(turn_raw_citations, documents)
        for citation in normalized_turn:
            if citation.cite_id:
                citation_map[citation.cite_id] = citation.to_dict()

        referenced_ids = extract_cite_ids(raw_text)
        selected: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for cite_id in referenced_ids:
            if cite_id in seen_ids:
                continue
            seen_ids.add(cite_id)
            if cite_id in citation_map:
                selected.append(citation_map[cite_id])
        final_citations = dedupe_citations(selected)
        known_ids = {
            citation["cite_id"]
            for citation in final_citations
            if isinstance(citation.get("cite_id"), str)
        }
        final_text = remove_unknown_cite_markers(raw_text, known_ids)
        if not final_text:
            yield _sse_event("error", {"message": "Tutor returned an empty response"})
            return

        message = Message(
            workspace_id=workspace_id,
            node_id=node_id,
            role="assistant",
            content=final_text,
            citations=final_citations,
        )
        db.add(message)
        workspace.updated_at = utcnow()
        db.commit()
        db.refresh(message)
        yield _sse_event(
            "done",
            {"message_id": str(message.id), "citations": final_citations},
        )
    except GeneratorExit:
        logger.info(
            "Client disconnected during tutor stream for workspace %s", workspace_id
        )
        return
    finally:
        db.close()
