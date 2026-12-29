from __future__ import annotations

import logging
import re
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.languages import LANGUAGE_BY_CODE
from app.models import Document, Job, Message, Node, Workspace, utcnow
from app.services.citations import dedupe_citations, normalize_citations
from app.services.jobs import UnrecoverableJobError
from app.services.sarvam import SarvamService
from app.services.citations import strip_cite_markers

logger = logging.getLogger(__name__)

RECAP_KIND = "recap"
MAX_RECAP_NODES = 30
MAX_EXPLANATION_CHARS = 1200
MAX_KEY_POINTS = 5

_SUMMARY_HEADING_RE = re.compile(
    r"(?im)^\s{0,3}#{1,6}\s*summary\s*:?\s*$"
)
_QUESTIONS_HEADING_RE = re.compile(
    r"(?im)^\s{0,3}#{1,6}\s*(?:recall\s+questions?|questions?)\s*:?\s*$"
)
_PLAIN_QUESTIONS_RE = re.compile(
    r"(?im)^\s*recall\s+questions?\s*:?\s*$"
)
_NUMBERED_RE = re.compile(r"(?m)^\s*(?:\d+[.)]|[-*•])\s+(.+?)\s*$")


def _language_label(workspace: Workspace) -> str:
    language = LANGUAGE_BY_CODE.get(workspace.language_code)
    if language is None:
        return workspace.language_code
    return f"{language.name} ({language.code})"


def _truncate(text: str, limit: int) -> str:
    value = " ".join((text or "").split())
    if len(value) <= limit:
        return value
    return value[: limit - 1].rstrip() + "…"


def load_explored_nodes(db: Session, workspace: Workspace) -> list[Node]:
    return list(
        db.scalars(
            select(Node)
            .where(
                Node.workspace_id == workspace.id,
                Node.explored_at.is_not(None),
            )
            .order_by(Node.depth, Node.sort_order, Node.created_at)
        ).all()
    )


def build_recap_prompt(workspace: Workspace, nodes: list[Node]) -> str:
    language_label = _language_label(workspace)
    lines: list[str] = [
        "You are the Anveshan tutor creating a recap for this learning workspace.",
        "",
        f"Workspace title: {workspace.title}",
        f"Mode: {workspace.mode}",
        f"Target language: {language_label}",
    ]
    if workspace.description:
        lines.append(f"Workspace request: {workspace.description}")

    lines.extend(["", "Explored nodes:"])
    for index, node in enumerate(nodes[:MAX_RECAP_NODES], start=1):
        lines.append(f"{index}. Title: {node.title}")
        if node.hook:
            lines.append(f"   Hook: {_truncate(node.hook, 300)}")
        if node.key_points:
            points = "; ".join(
                _truncate(point, 200) for point in node.key_points[:MAX_KEY_POINTS]
            )
            lines.append(f"   Key points: {points}")
        if node.explanation:
            lines.append(
                f"   Explanation: {_truncate(node.explanation, MAX_EXPLANATION_CHARS)}"
            )

    lines.extend(
        [
            "",
            "Instructions:",
            "- Write a short summary (2-4 sentences) of what the user has explored.",
            "- Write exactly 3 recall questions that test understanding of the explored material.",
            f"- Respond only in {language_label}. Do not add English meta commentary.",
            "- Use exactly this Markdown format:",
            "## Summary",
            "<summary>",
            "",
            "## Recall questions",
            "1. <question>",
            "2. <question>",
            "3. <question>",
        ]
    )
    return "\n".join(lines)


def parse_recap_content(content: str) -> tuple[str, list[str]]:
    """Split a recap message into a summary and up to three recall questions."""
    text = (content or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return "", []

    summary = ""
    questions: list[str] = []
    summary_match = _SUMMARY_HEADING_RE.search(text)
    questions_match = _QUESTIONS_HEADING_RE.search(text) or _PLAIN_QUESTIONS_RE.search(
        text
    )

    if summary_match and questions_match and questions_match.start() > summary_match.end():
        summary = text[summary_match.end() : questions_match.start()].strip()
        question_block = text[questions_match.end() :].strip()
        questions = [match.group(1).strip() for match in _NUMBERED_RE.finditer(question_block)]
    elif summary_match:
        summary = text[summary_match.end() :].strip()
    elif questions_match:
        summary = text[: questions_match.start()].strip()
        question_block = text[questions_match.end() :].strip()
        questions = [match.group(1).strip() for match in _NUMBERED_RE.finditer(question_block)]
    else:
        summary = text

    if not summary:
        summary = text

    cleaned_questions: list[str] = []
    seen: set[str] = set()
    for question in questions:
        normalized = " ".join(question.split())
        if not normalized:
            continue
        key = normalized.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned_questions.append(normalized)
        if len(cleaned_questions) >= 3:
            break

    return summary.strip(), cleaned_questions


def format_recap_content(summary: str, questions: list[str]) -> str:
    lines = ["## Summary", summary.strip(), "", "## Recall questions"]
    if questions:
        lines.extend(
            f"{index}. {question}" for index, question in enumerate(questions, 1)
        )
    else:
        lines.append("No recall questions were generated.")
    return "\n".join(lines).strip()


def recap_read_from_message(message: Message) -> dict[str, Any]:
    summary, questions = parse_recap_content(message.content)
    return {
        "message_id": message.id,
        "content": message.content,
        "summary": summary,
        "recall_questions": questions,
        "created_at": message.created_at,
    }


def get_latest_recap(db: Session, workspace: Workspace) -> Message | None:
    return db.scalars(
        select(Message)
        .where(
            Message.workspace_id == workspace.id,
            Message.kind == RECAP_KIND,
        )
        .order_by(Message.created_at.desc())
    ).first()


def _collect_recap_turn(
    sarvam: SarvamService, session_id: str, prompt: str
) -> tuple[str, list[dict[str, Any]]]:
    text_parts: list[str] = []
    citations: list[dict[str, Any]] = []
    finished = False
    error_message: str | None = None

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
                if delta:
                    text_parts.append(str(delta))
            elif kind == "data-citations":
                raw = data.get("citations")
                if isinstance(raw, list):
                    citations.extend(item for item in raw if isinstance(item, dict))
            elif kind == "error":
                error_message = str(
                    payload.get("errorText")
                    or payload.get("message")
                    or data.get("message")
                    or "Recap turn failed"
                )
                break
            elif kind == "finish":
                finished = True

    if error_message:
        raise RuntimeError(error_message)
    if not finished:
        raise RuntimeError("Recap turn ended before completion")
    return "".join(text_parts), citations


def recap_workspace(
    db: Session,
    job: Job,
    sarvam: SarvamService,
    storage: Any,
) -> dict[str, Any]:
    """Generate a recap of explored branches and store it as a message."""
    _ = storage
    if job.workspace_id is None:
        raise UnrecoverableJobError("recap job has no workspace_id")
    workspace = db.get(Workspace, job.workspace_id)
    if workspace is None:
        raise UnrecoverableJobError("Workspace not found")

    if isinstance(job.result, dict) and job.result.get("message_id"):
        existing = db.get(Message, job.result["message_id"])
        if existing is not None:
            return dict(job.result)

    if workspace.status != "ready":
        raise UnrecoverableJobError(
            f"Workspace must be ready to create a recap (status: {workspace.status})"
        )
    if not workspace.tutor_agent_id:
        raise UnrecoverableJobError("Workspace has no tutor agent provisioned")

    nodes = load_explored_nodes(db, workspace)
    if not nodes:
        raise UnrecoverableJobError(
            "Explore at least one branch before requesting a recap"
        )

    documents = list(
        db.scalars(
            select(Document)
            .where(Document.workspace_id == workspace.id)
            .order_by(Document.created_at)
        ).all()
    )
    prompt = build_recap_prompt(workspace, nodes)

    session_id = sarvam.create_tutor_session(
        agent_id=workspace.tutor_agent_id,
        title=f"{workspace.title} — recap",
        end_user_id=str(workspace.user_id),
        metadata={"workspace_id": str(workspace.id), "role": "recap"},
        idempotency_key=(
            f"anveshan-recap-{workspace.id}-{job.id}-attempt-{job.attempts}"
        ),
    )
    started = time.perf_counter()
    try:
        raw_text, raw_citations = _collect_recap_turn(sarvam, session_id, prompt)
    finally:
        try:
            sarvam.delete_session(session_id)
        except Exception as exc:  # noqa: BLE001 - best-effort cleanup
            logger.warning("Failed to delete recap session %s: %s", session_id, exc)
    elapsed = round(time.perf_counter() - started, 3)

    final_text = strip_cite_markers(raw_text).strip()
    if not final_text:
        raise RuntimeError("Tutor returned an empty recap")

    summary, questions = parse_recap_content(final_text)
    content = format_recap_content(summary, questions)

    normalized = normalize_citations(raw_citations, documents)
    citation_dicts = dedupe_citations(
        [citation.to_dict() for citation in normalized]
    )

    message = Message(
        workspace_id=workspace.id,
        node_id=None,
        role="assistant",
        kind=RECAP_KIND,
        content=content,
        citations=citation_dicts,
    )
    db.add(message)
    workspace.updated_at = utcnow()
    db.commit()
    db.refresh(message)

    result = {
        "message_id": str(message.id),
        "summary": summary,
        "recall_questions": questions,
        "content": content,
        "citations": citation_dicts,
        "nodes_used": len(nodes),
        "latency_seconds": elapsed,
    }
    logger.info(
        "Created recap for workspace %s in %.2fs (%d explored nodes, %d questions)",
        workspace.id,
        elapsed,
        len(nodes),
        len(questions),
    )
    return result
