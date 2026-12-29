from __future__ import annotations

import logging
import re
import time
import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.languages import LANGUAGE_BY_CODE
from app.models import (
    Document,
    Job,
    MapEvent,
    Message,
    Node,
    Source,
    Workspace,
    utcnow,
)
from app.schemas.map import ChildBranch, MapPatch
from app.services.citations import (
    NormalizedCitation,
    find_citation_for_ref,
    normalize_citations,
    rewrite_cite_markers,
    select_citations_for_refs,
    strip_cite_markers,
)
from app.services.jobs import UnrecoverableJobError
from app.services.map_builder import (
    MapBuildError,
    MapValidationError,
    _determine_origin,
    _normalize_questions,
    _normalize_source_refs,
    normalize_title,
    title_key,
)
from app.services.sarvam import SarvamService

logger = logging.getLogger(__name__)

MAX_DEPTH = 5
MAX_NODES = 80
MAX_EXPAND_CHILDREN = 5
MAX_KEY_POINTS = 5
MAX_SUMMARY_CHARS = 400

_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_EMPHASIS_RE = re.compile(r"(?<!\w)(\*\*|__|\*|_)(.+?)\1(?!\w)")
_SENTENCE_BOUNDARY_RE = re.compile(r"[.!?।]")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?।])\s+")
_CITE_SPAN_RE = re.compile(r"\[cite:[^\]]*\]")


def _strip_inline_markdown(text: str) -> str:
    if not text:
        return ""
    cleaned = _MD_LINK_RE.sub(r"\1", str(text))
    cleaned = cleaned.replace("`", "")
    cleaned = _EMPHASIS_RE.sub(r"\2", cleaned)
    lines: list[str] = []
    for line in cleaned.splitlines():
        stripped = line.lstrip()
        while stripped and stripped[0] in "#>*_":
            stripped = stripped[1:].lstrip()
        lines.append(stripped)
    return " ".join(" ".join(lines).split())


def _visible_chars_and_indices(text: str) -> tuple[str, list[int]]:
    """Return text without cite markers and the original end index of each char."""
    chars: list[str] = []
    indices: list[int] = []
    index = 0
    while index < len(text):
        marker = _CITE_SPAN_RE.match(text, index)
        if marker:
            index = marker.end()
            continue
        chars.append(text[index])
        indices.append(index + 1)
        index += 1
    return "".join(chars), indices


def _normalize_summary(text: str | None) -> str:
    cleaned = _strip_inline_markdown(text or "")
    if not cleaned:
        return ""
    visible, indices = _visible_chars_and_indices(cleaned)
    if len(visible) <= MAX_SUMMARY_CHARS:
        return cleaned
    window = visible[:MAX_SUMMARY_CHARS]
    last_boundary = -1
    for match in _SENTENCE_BOUNDARY_RE.finditer(window):
        last_boundary = match.end()
    if last_boundary > 0:
        cut = indices[last_boundary - 1]
        while True:
            probe = cut
            while probe < len(cleaned) and cleaned[probe] in " \t":
                probe += 1
            marker = _CITE_SPAN_RE.match(cleaned, probe)
            if marker is None:
                break
            cut = marker.end()
        return cleaned[:cut].strip()
    return cleaned[: indices[MAX_SUMMARY_CHARS - 1]].rstrip()


def _derive_summary(explanation: str) -> str:
    cleaned = _strip_inline_markdown(explanation or "")
    if not cleaned:
        return ""
    sentences = [
        sentence.strip()
        for sentence in _SENTENCE_SPLIT_RE.split(cleaned)
        if sentence.strip()
    ]
    return _normalize_summary(" ".join(sentences[:2]))


def _normalize_explanation(text: str | None) -> str:
    if not text:
        return ""
    normalized = str(text).replace("\r\n", "\n").replace("\r", "\n").strip()
    while "\n\n\n" in normalized:
        normalized = normalized.replace("\n\n\n", "\n\n")
    return normalized[:8000]


def _normalize_key_points(points: list[str]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for point in points:
        text = " ".join(str(point).split())
        if not text:
            continue
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(text[:1000])
        if len(result) >= MAX_KEY_POINTS:
            break
    return result


def validate_expand_patch(
    patch: MapPatch,
    workspace: Workspace,
    target_node: Node,
    existing_children: list[Node],
    *,
    remaining_budget: int | None = None,
) -> MapPatch:
    """Validate and normalize an expand MapPatch.

    Raises MapValidationError when the patch violates the expand contract.
    """
    _ = workspace  # Reserved for future mode-specific checks.
    if patch.action != "expand":
        raise MapValidationError(
            f"Expand patch must have action='expand' (got {patch.action!r})"
        )
    requested_id = str(target_node.id).strip().lower()
    got_id = (
        str(patch.target_node_id).strip().lower()
        if patch.target_node_id is not None
        else ""
    )
    if got_id != requested_id:
        raise MapValidationError(
            "Expand patch target_node_id must match the requested node ID"
        )
    if patch.root is not None:
        raise MapValidationError("Expand patch must have root=null")

    explanation = _normalize_explanation(patch.target_explanation)
    if not explanation:
        raise MapValidationError("Expand patch must include target_explanation")

    summary = _normalize_summary(patch.target_summary) or _derive_summary(explanation)
    key_points = _normalize_key_points(patch.key_points)

    budget = MAX_NODES if remaining_budget is None else max(0, remaining_budget)
    children_allowed = target_node.depth < MAX_DEPTH and budget > 0
    max_children = min(MAX_EXPAND_CHILDREN, budget) if children_allowed else 0

    seen_titles = {title_key(target_node.title)}
    seen_titles.update(title_key(child.title) for child in existing_children)

    children: list[ChildBranch] = []
    if max_children > 0:
        for child in patch.children:
            title = normalize_title(child.title)
            hook = " ".join(child.hook.split())
            if not title or not hook:
                continue
            key = title_key(title)
            if key in seen_titles:
                continue
            seen_titles.add(key)
            children.append(
                ChildBranch(
                    title=title[:300],
                    hook=hook[:1000],
                    suggested_questions=_normalize_questions(
                        child.suggested_questions
                    ),
                    source_refs=_normalize_source_refs(child.source_refs),
                )
            )
            if len(children) >= max_children:
                break

    return MapPatch(
        action="expand",
        target_node_id=str(target_node.id),
        root=None,
        target_explanation=explanation,
        target_summary=summary,
        key_points=key_points,
        children=children,
        suggested_questions=_normalize_questions(patch.suggested_questions),
    )


def build_expand_prompt(
    workspace: Workspace,
    target_node: Node,
    ancestors: list[Node],
    existing_children: list[Node],
    question: str | None,
    remaining_budget: int,
) -> str:
    language = LANGUAGE_BY_CODE.get(workspace.language_code)
    language_label = (
        f"{language.name} ({language.code})" if language else workspace.language_code
    )

    path_titles = [node.title for node in ancestors]
    if not path_titles or path_titles[-1] != target_node.title:
        path_titles.append(target_node.title)
    ancestor_path = " → ".join(path_titles)

    existing_titles = ", ".join(child.title for child in existing_children) or "none"
    children_allowed = target_node.depth < MAX_DEPTH and remaining_budget > 0

    lines: list[str] = [
        "Expand one branch of this Anveshan mind map.",
        "",
        f"Workspace title: {workspace.title}",
        f"Mode: {workspace.mode}",
        f"Target language: {language_label}",
        f"Target node ID: {target_node.id}",
        f"Target node title: {target_node.title}",
        f"Target node hook: {target_node.hook}",
        f"Ancestor path: {ancestor_path}",
        f"Current depth: {target_node.depth} (max depth {MAX_DEPTH})",
        f"Remaining node budget: {remaining_budget}",
        f"Existing child titles: {existing_titles}",
    ]

    if question:
        lines.extend(["", f"User follow-up question: {question}"])

    if workspace.mode == "document":
        lines.append(
            "Use only the attached document(s) and the knowledge base. Do not use web search."
        )
    elif workspace.mode == "web":
        lines.append(
            "Use web search where useful and ground the explanation in the web sources you find."
        )
    else:
        lines.append(
            "Use both the attached document(s) and web search where useful. Include document "
            "and web sources in source_refs."
        )

    lines.extend(
        [
            "",
            "Return exactly one MapPatch with action=\"expand\" containing ONLY:",
            f"- target_node_id: \"{target_node.id}\" (must match exactly).",
            "- root: null.",
            "- target_explanation: a concise explanation of the target node (Markdown allowed).",
            "- target_summary: a 1-2 sentence plain-text summary of the explanation (no Markdown, under 400 characters; inline [cite:<ref>] markers allowed).",
            "- key_points: 0 to 5 short key points.",
            "- children: 0 to 5 direct children only. Each child has title, hook (a one-line "
            "teaser), 0 to 4 suggested_questions, and source_refs.",
            "- suggested_questions: 0 to 4 follow-up questions for this branch.",
            "",
            "Rules:",
            "- Explain the target node concisely.",
            "- target_summary must be plain text, not Markdown, and must summarise the explanation, not the children.",
            "- If a user follow-up question is present, answer it in target_explanation.",
            "- Return only direct children; never grandchildren.",
            "- Do not repeat the parent title or any existing child title.",
            "- If the answer does not create genuine sub-topics, return zero children.",
            "- Cite sources in source_refs. For document sources, put the document filename in "
            "source_refs.ref; for web sources, put the exact URL you used. Never invent URLs "
            "or sources.",
            "- For target_explanation, target_summary, and key_points, cite source-dependent "
            "claims inline with [cite:<ref>] markers. Use the exact document filename/title "
            "or web URL as <ref> (the same values as source_refs), place the marker "
            "immediately after the supported sentence or clause, keep citations sparse, and "
            "never invent refs.",
            "- Do not add a separate Sources list, and do not put citation markers in titles, "
            "hooks, or suggested questions.",
            f"- Write all explanations, key points, titles, hooks, and suggested questions in "
            f"{language_label}.",
        ]
    )

    if not children_allowed:
        if target_node.depth >= MAX_DEPTH:
            lines.append(
                f"- This node is at the maximum depth ({MAX_DEPTH}); children must be [] "
                "(explanation only)."
            )
        else:
            lines.append(
                "- The workspace node budget is exhausted; children must be [] "
                "(explanation only)."
            )

    return "\n".join(lines)


def _source_dedupe_key(
    kind: str,
    url: str | None,
    title: str,
    quote: str | None,
) -> tuple[str, str, str]:
    return (
        kind,
        (url or title or "").strip().lower(),
        (quote or "").strip().lower(),
    )


def _citation_source_key(citation: NormalizedCitation) -> tuple[str, str, str]:
    return _source_dedupe_key(
        citation.kind, citation.url, citation.title, citation.quote
    )


def _existing_sources_by_key(
    db: Session, node_id: Any
) -> dict[tuple[str, str, str], Source]:
    sources = db.scalars(
        select(Source).where(Source.node_id == node_id)
    ).all()
    mapping: dict[tuple[str, str, str], Source] = {}
    for source in sources:
        key = _source_dedupe_key(source.kind, source.url, source.title, source.quote)
        mapping.setdefault(key, source)
    return mapping


def _create_sources_deduped(
    db: Session,
    workspace_id: Any,
    node: Node,
    citations: list[NormalizedCitation],
    existing_sources: dict[tuple[str, str, str], Source],
) -> tuple[int, dict[int, Source]]:
    created = 0
    by_citation: dict[int, Source] = {}
    for citation in citations:
        key = _citation_source_key(citation)
        source = existing_sources.get(key)
        if source is None:
            source = Source(
                workspace_id=workspace_id,
                node_id=node.id,
                kind=citation.kind,
                title=citation.title,
                url=citation.url,
                document_id=citation.document_id,
                location=citation.location,
                quote=citation.quote,
                verified=True,
            )
            db.add(source)
            existing_sources[key] = source
            created += 1
        by_citation[id(citation)] = source
    if created:
        db.flush()
    return created, by_citation


def build_expand_guide_message(target_title: str, patch: MapPatch) -> str:
    lines = [f"Explored “{target_title}”."]
    if patch.target_explanation:
        lines.extend(["", patch.target_explanation.strip()])
    if patch.key_points:
        lines.extend(["", "Key points:"])
        lines.extend(f"• {point}" for point in patch.key_points)
    if patch.children:
        lines.extend(["", "New branches:"])
        lines.extend(
            f"• {child.title} — {child.hook}" for child in patch.children
        )
    return strip_cite_markers("\n".join(lines))


def apply_expand_patch(
    db: Session,
    workspace: Workspace,
    job: Job,
    target_node: Node,
    existing_children: list[Node],
    patch: MapPatch,
    citations: list[dict[str, Any]],
    documents: list[Document],
    question: str | None,
) -> dict[str, Any]:
    """Persist an expansion in one transaction."""
    normalized = normalize_citations(citations, documents)
    now = utcnow()

    try:
        next_sort_order = (
            max((child.sort_order for child in existing_children), default=-1) + 1
        )
        child_nodes: list[Node] = []
        for index, child in enumerate(patch.children):
            child_node = Node(
                workspace_id=workspace.id,
                parent_id=target_node.id,
                title=child.title,
                title_normalized=title_key(child.title),
                hook=child.hook,
                summary=None,
                explanation=None,
                key_points=[],
                suggested_questions=list(child.suggested_questions),
                depth=target_node.depth + 1,
                sort_order=next_sort_order + index,
                origin=_determine_origin(workspace.mode, child, normalized),
                created_by_job_id=job.id,
            )
            db.add(child_node)
            child_nodes.append(child_node)
        db.flush()

        target_sources = _existing_sources_by_key(db, target_node.id)
        source_count, source_by_citation = _create_sources_deduped(
            db, workspace.id, target_node, normalized, target_sources
        )

        def resolve_ref(ref: str) -> str | None:
            citation = find_citation_for_ref(ref, normalized)
            if citation is None:
                return None
            source = source_by_citation.get(id(citation))
            return str(source.id) if source is not None else None

        explanation = rewrite_cite_markers(
            patch.target_explanation or "", resolve_ref
        )
        summary = rewrite_cite_markers(patch.target_summary or "", resolve_ref)
        key_points: list[str] = []
        for point in patch.key_points:
            rewritten = rewrite_cite_markers(point, resolve_ref)
            if rewritten:
                key_points.append(rewritten)

        target_node.explanation = explanation
        target_node.summary = summary or _derive_summary(explanation)
        target_node.key_points = key_points
        target_node.suggested_questions = list(patch.suggested_questions)
        target_node.explored_at = now
        target_node.updated_at = now

        for child, child_node in zip(patch.children, child_nodes, strict=True):
            if child.source_refs:
                child_citations = select_citations_for_refs(
                    child.source_refs, normalized
                )
                if not child_citations:
                    child_citations = normalized
            else:
                child_citations = normalized
            child_source_count, _ = _create_sources_deduped(
                db,
                workspace.id,
                child_node,
                child_citations,
                {},
            )
            source_count += child_source_count

        db.add(
            MapEvent(
                workspace_id=workspace.id,
                node_id=target_node.id,
                type="expand_node",
                patch=patch.model_dump(mode="json"),
            )
        )
        if question:
            db.add(
                Message(
                    workspace_id=workspace.id,
                    node_id=target_node.id,
                    role="user",
                    content=question,
                    citations=[],
                )
            )
        db.add(
            Message(
                workspace_id=workspace.id,
                node_id=target_node.id,
                role="assistant",
                content=build_expand_guide_message(target_node.title, patch),
                citations=[citation.to_dict() for citation in normalized],
            )
        )

        workspace.graph_version = (workspace.graph_version or 0) + 1
        workspace.updated_at = now
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "node_id": str(target_node.id),
        "children_added": len(child_nodes),
        "child_ids": [str(child.id) for child in child_nodes],
        "source_count": source_count,
        "graph_version": workspace.graph_version,
    }


def _load_ancestors(db: Session, target_node: Node) -> list[Node]:
    ancestors: list[Node] = []
    seen: set[Any] = {target_node.id}
    parent_id = target_node.parent_id
    while parent_id is not None and parent_id not in seen:
        seen.add(parent_id)
        parent = db.get(Node, parent_id)
        if parent is None:
            break
        ancestors.append(parent)
        parent_id = parent.parent_id
    ancestors.reverse()
    return ancestors


def _existing_expansion_summary(
    db: Session,
    workspace: Workspace,
    target_node: Node,
    job: Job,
) -> dict[str, Any] | None:
    if isinstance(job.result, dict) and job.result.get("node_id") == str(target_node.id):
        return dict(job.result)
    job_children = list(
        db.scalars(
            select(Node)
            .where(
                Node.parent_id == target_node.id,
                Node.created_by_job_id == job.id,
            )
            .order_by(Node.sort_order, Node.created_at)
        ).all()
    )
    if not job_children:
        return None
    return {
        "node_id": str(target_node.id),
        "children_added": len(job_children),
        "child_ids": [str(child.id) for child in job_children],
        "source_count": 0,
        "graph_version": workspace.graph_version,
    }


def expand_node(
    db: Session,
    job: Job,
    sarvam: SarvamService,
    storage: Any,
) -> dict[str, Any]:
    """Call the builder to expand one node and persist the patch atomically."""
    _ = storage
    if job.workspace_id is None:
        raise UnrecoverableJobError("expand_node job has no workspace_id")
    workspace = db.get(Workspace, job.workspace_id)
    if workspace is None:
        raise UnrecoverableJobError("Workspace not found")

    payload = job.payload if isinstance(job.payload, dict) else {}
    raw_node_id = payload.get("node_id")
    try:
        node_id = uuid.UUID(str(raw_node_id))
    except (TypeError, ValueError) as exc:
        raise UnrecoverableJobError("expand_node job has an invalid node_id") from exc

    target_node = db.get(Node, node_id)
    if target_node is None or target_node.workspace_id != workspace.id:
        raise UnrecoverableJobError("Target node not found in workspace")

    raw_question = payload.get("question")
    question = (
        " ".join(str(raw_question).split())
        if isinstance(raw_question, str) and raw_question.strip()
        else None
    )

    existing_summary = _existing_expansion_summary(db, workspace, target_node, job)
    if existing_summary is not None:
        return existing_summary

    if workspace.status != "ready":
        raise UnrecoverableJobError(
            f"Workspace must be ready to expand nodes (status: {workspace.status})"
        )
    if not workspace.builder_agent_id:
        raise UnrecoverableJobError("Workspace has no builder agent provisioned")

    ancestors = _load_ancestors(db, target_node)
    existing_children = list(
        db.scalars(
            select(Node)
            .where(Node.parent_id == target_node.id)
            .order_by(Node.sort_order, Node.created_at)
        ).all()
    )
    node_count = (
        db.scalar(
            select(func.count(Node.id)).where(Node.workspace_id == workspace.id)
        )
        or 0
    )
    remaining_budget = max(0, MAX_NODES - int(node_count))
    documents = list(
        db.scalars(
            select(Document)
            .where(Document.workspace_id == workspace.id)
            .order_by(Document.created_at)
        ).all()
    )

    session_id = sarvam.create_builder_session(
        agent_id=workspace.builder_agent_id,
        title=f"{workspace.title} — expand {target_node.title}",
        end_user_id=str(workspace.user_id),
        metadata={
            "workspace_id": str(workspace.id),
            "role": "builder",
            "node_id": str(target_node.id),
        },
        idempotency_key=(
            f"anveshan-builder-{workspace.id}-expand-{job.id}-attempt-{job.attempts}"
        ),
    )
    prompt = build_expand_prompt(
        workspace,
        target_node,
        ancestors,
        existing_children,
        question,
        remaining_budget,
    )
    started = time.perf_counter()
    try:
        result = sarvam.run_structured_turn(session_id, prompt)
    finally:
        try:
            sarvam.delete_session(session_id)
        except Exception as exc:  # noqa: BLE001 - best-effort cleanup
            logger.warning(
                "Failed to delete builder session %s: %s", session_id, exc
            )
    elapsed = round(time.perf_counter() - started, 3)

    if result.output_errors:
        raise MapBuildError(
            "Builder returned invalid structured output: "
            + "; ".join(result.output_errors)
        )
    if result.structured_output is None:
        if result.output_skipped:
            raise MapBuildError(
                f"Builder did not produce an expansion (skipped: {result.output_skipped})"
            )
        if result.turn_limit:
            kind = result.turn_limit.get("kind") or "limit"
            raise MapBuildError(
                f"Builder hit a turn limit ({kind}) before returning an expansion"
            )
        raise MapBuildError("Builder returned no structured expansion output")

    try:
        patch = MapPatch.model_validate(result.structured_output)
    except ValidationError as exc:
        raise MapBuildError(f"Builder output did not match MapPatch: {exc}") from exc

    try:
        patch = validate_expand_patch(
            patch,
            workspace,
            target_node,
            existing_children,
            remaining_budget=remaining_budget,
        )
    except MapValidationError as exc:
        raise MapBuildError(f"Invalid expansion: {exc}") from exc

    summary = apply_expand_patch(
        db,
        workspace,
        job,
        target_node,
        existing_children,
        patch,
        result.citations,
        documents,
        question,
    )
    summary["builder_latency_seconds"] = elapsed
    summary["citations_count"] = len(result.citations)
    if result.usage is not None:
        summary["usage"] = result.usage
    logger.info(
        "Expanded node %s in workspace %s in %.2fs (%d children, %d sources)",
        target_node.id,
        workspace.id,
        elapsed,
        summary["children_added"],
        summary["source_count"],
    )
    return summary
