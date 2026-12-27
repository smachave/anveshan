from __future__ import annotations

import logging
import re
import time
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
from app.schemas.map import ChildBranch, MapPatch, RootInfo, SourceRef
from app.services.citations import (
    NormalizedCitation,
    normalize_citations,
    resolve_ref_kinds,
)
from app.services.sarvam import SarvamService

logger = logging.getLogger(__name__)

MAX_OUTLINE_CHARS = 10_000
MAX_INITIAL_CHILDREN = 6
MIN_INITIAL_CHILDREN = 3

_ATX_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_SETEXT_UNDERLINE_RE = re.compile(r"^(=+|-+)\s*$")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?।])\s+")


class MapValidationError(ValueError):
    """Raised when a MapPatch violates the server-side map contract."""


class MapBuildError(RuntimeError):
    """Raised when the builder fails to produce a usable map patch."""


def normalize_title(title: str) -> str:
    return " ".join(str(title).split())


def title_key(title: str) -> str:
    return normalize_title(title).lower()


def _normalize_questions(questions: list[str], *, max_items: int = 4) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for question in questions:
        text = " ".join(str(question).split())
        if not text:
            continue
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(text[:300])
        if len(result) >= max_items:
            break
    return result


def _normalize_source_refs(refs: list[SourceRef]) -> list[SourceRef]:
    result: list[SourceRef] = []
    seen: set[str] = set()
    for source_ref in refs:
        ref = " ".join(str(source_ref.ref).split())
        if not ref:
            continue
        key = ref.lower()
        if key in seen:
            continue
        seen.add(key)
        quote = (
            " ".join(str(source_ref.quote).split()) if source_ref.quote else None
        )
        result.append(
            SourceRef(
                ref=ref[:1000],
                quote=quote[:2000] if quote else None,
            )
        )
        if len(result) >= 5:
            break
    return result


def validate_initial_patch(patch: MapPatch, workspace: Workspace) -> MapPatch:
    """Validate and normalize an initial MapPatch.

    Raises MapValidationError when the patch violates the initial-map contract.
    """
    _ = workspace  # Reserved for future mode-specific checks.
    if patch.action != "initial":
        raise MapValidationError(
            f"Initial map patch must have action='initial' (got {patch.action!r})"
        )
    if patch.target_node_id is not None:
        raise MapValidationError("Initial map patch must have target_node_id=null")
    if patch.root is None:
        raise MapValidationError("Initial map patch must include root")
    if patch.target_explanation is not None:
        raise MapValidationError(
            "Initial map patch must have target_explanation=null"
        )
    if patch.target_summary:
        raise MapValidationError("Initial map patch must have target_summary=null")
    if patch.key_points:
        raise MapValidationError("Initial map patch must have key_points=[]")

    root_title = normalize_title(patch.root.title)
    root_overview = " ".join(patch.root.overview.split())
    if not root_title:
        raise MapValidationError("Initial map root title cannot be empty")
    if not root_overview:
        raise MapValidationError("Initial map root overview cannot be empty")

    if len(patch.children) < MIN_INITIAL_CHILDREN:
        raise MapValidationError(
            f"Initial map must have at least {MIN_INITIAL_CHILDREN} branches "
            f"(got {len(patch.children)})"
        )
    if len(patch.children) > MAX_INITIAL_CHILDREN:
        raise MapValidationError(
            f"Initial map must have at most {MAX_INITIAL_CHILDREN} branches "
            f"(got {len(patch.children)})"
        )

    seen_titles = {title_key(root_title)}
    children: list[ChildBranch] = []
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
                suggested_questions=_normalize_questions(child.suggested_questions),
                source_refs=_normalize_source_refs(child.source_refs),
            )
        )

    if len(children) < MIN_INITIAL_CHILDREN:
        raise MapValidationError(
            f"Initial map must have at least {MIN_INITIAL_CHILDREN} unique branches "
            f"(got {len(children)})"
        )

    return MapPatch(
        action="initial",
        target_node_id=None,
        root=RootInfo(
            title=root_title[:300],
            overview=root_overview[:4000],
        ),
        target_explanation=None,
        target_summary=None,
        key_points=[],
        children=children,
        suggested_questions=_normalize_questions(patch.suggested_questions),
    )


def _outline_text(parsed_outline: Any) -> str:
    if isinstance(parsed_outline, str):
        return parsed_outline.strip()
    if isinstance(parsed_outline, dict):
        for key in ("text", "outline"):
            value = parsed_outline.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return ""


def build_initial_prompt(workspace: Workspace, documents: list[Document]) -> str:
    language = LANGUAGE_BY_CODE.get(workspace.language_code)
    language_label = (
        f"{language.name} ({language.code})" if language else workspace.language_code
    )

    lines: list[str] = [
        "Create the starting mind map for this Anveshan learning workspace.",
        "",
        f"Workspace title: {workspace.title}",
        f"Mode: {workspace.mode}",
        f"Target language: {language_label}",
    ]

    if workspace.description:
        lines.append(f"User request: {workspace.description}")

    if documents:
        filenames = ", ".join(document.filename for document in documents)
        lines.append(f"Attached document(s): {filenames}")

    if workspace.mode == "document":
        lines.append(
            "Use only the attached document(s) and the outline below. Do not use web search."
        )
    elif workspace.mode == "web":
        lines.append(
            "Use web search to research the topic and ground the map in the web sources you find."
        )
    else:
        lines.append(
            "Use both the attached document(s) and web search where useful. Include document "
            "and web sources in source_refs."
        )

    outline_blocks: list[str] = []
    for document in documents:
        outline = _outline_text(document.parsed_outline)
        if outline:
            outline_blocks.append(
                f"Document outline for {document.filename}:\n{outline}"
            )
    if outline_blocks:
        lines.extend(["", "Document outline(s):", *outline_blocks])

    lines.extend(
        [
            "",
            "Return exactly one MapPatch with action=\"initial\" containing ONLY:",
            "- root: {title, overview} for the whole topic.",
            "- children: 3 to 6 top-level branches. Each branch has title, hook (a one-line "
            "teaser), 0 to 4 suggested_questions, and source_refs.",
            "- suggested_questions: 0 to 4 questions for the whole map.",
            "",
            "Do NOT include explanations, key_points, or grandchildren. key_points must be [], "
            "target_node_id must be null, target_explanation must be null, and "
            "target_summary must be null.",
            f"Write all titles, overview, hooks, and suggested questions in {language_label}.",
            "Ground the map in the provided sources. For document sources, put the document "
            "filename in source_refs.ref; for web sources, put the exact URL you used. Never "
            "invent URLs or sources.",
        ]
    )
    return "\n".join(lines)


def _first_sentence(text: str, *, max_length: int = 300) -> str:
    collapsed = " ".join(text.split())
    if not collapsed:
        return ""
    parts = _SENTENCE_SPLIT_RE.split(collapsed, maxsplit=1)
    sentence = parts[0].strip()
    if len(sentence) > max_length:
        sentence = sentence[:max_length].rstrip() + "…"
    return sentence


def _extract_sections(markdown: str) -> list[tuple[str, str]]:
    lines = markdown.splitlines()
    sections: list[tuple[str, str]] = []
    current_heading: str | None = None
    body_lines: list[str] = []
    index = 0

    while index < len(lines):
        line = lines[index]
        stripped = line.strip()
        heading_match = _ATX_HEADING_RE.match(stripped)
        if heading_match:
            if current_heading is not None:
                sections.append((current_heading, "\n".join(body_lines)))
            current_heading = (
                f"{heading_match.group(1)} {heading_match.group(2).strip()}"
            )
            body_lines = []
            index += 1
            continue

        if (
            index + 1 < len(lines)
            and stripped
            and not stripped.startswith(("#", "-", "*", "+", ">", "|"))
            and _SETEXT_UNDERLINE_RE.match(lines[index + 1].strip())
        ):
            if current_heading is not None:
                sections.append((current_heading, "\n".join(body_lines)))
            level = 1 if lines[index + 1].strip().startswith("=") else 2
            current_heading = f"{'#' * level} {stripped}"
            body_lines = []
            index += 2
            continue

        body_lines.append(line)
        index += 1

    if current_heading is not None:
        sections.append((current_heading, "\n".join(body_lines)))
    return sections


def build_outline(
    markdown: str,
    *,
    max_chars: int = MAX_OUTLINE_CHARS,
) -> tuple[str, bool]:
    """Build a compact outline from parsed markdown.

    Returns (outline_text, truncated). Keeps headings and the first sentence of
    each section, capped at max_chars.
    """
    if not markdown or not markdown.strip():
        return "", False

    sections = _extract_sections(markdown)
    lines: list[str] = []
    if sections:
        for heading, body in sections:
            lines.append(heading)
            sentence = _first_sentence(body)
            if sentence:
                lines.append(sentence)
    else:
        paragraphs = [
            paragraph.strip()
            for paragraph in re.split(r"\n\s*\n", markdown)
            if paragraph.strip()
        ]
        for paragraph in paragraphs:
            sentence = _first_sentence(paragraph)
            if sentence:
                lines.append(sentence)
        if not lines:
            sentence = _first_sentence(markdown)
            if sentence:
                lines.append(sentence)

    output_lines: list[str] = []
    total = 0
    truncated = False
    for line in lines:
        if not line:
            continue
        addition = len(line) + (1 if output_lines else 0)
        if total + addition <= max_chars:
            output_lines.append(line)
            total += addition
            continue
        remaining = max_chars - total - (1 if output_lines else 0)
        if remaining > 1:
            output_lines.append(line[: remaining - 1].rstrip() + "…")
        truncated = True
        break

    text = "\n".join(output_lines).strip()
    if len(text) > max_chars:
        text = text[: max_chars - 1].rstrip() + "…"
        truncated = True
    if not text:
        collapsed = " ".join(markdown.split())
        if len(collapsed) > max_chars:
            return collapsed[: max_chars - 1].rstrip() + "…", True
        return collapsed, False
    return text, truncated


def _determine_origin(
    mode: str,
    child: ChildBranch,
    citations: list[NormalizedCitation],
) -> str:
    if mode == "document":
        return "document"
    if mode == "web":
        return "web"
    has_document, has_web = resolve_ref_kinds(child.source_refs, citations)
    if has_document and has_web:
        return "hybrid"
    if has_web:
        return "web"
    if has_document:
        return "document"
    return "hybrid"


def _create_sources_for_node(
    db: Session,
    workspace_id: Any,
    node: Node,
    citations: list[NormalizedCitation],
) -> int:
    seen: set[tuple[str, str, str, str, str]] = set()
    created = 0
    for citation in citations:
        key = citation.dedupe_key()
        if key in seen:
            continue
        seen.add(key)
        db.add(
            Source(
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
        )
        created += 1
    return created


def build_guide_message(patch: MapPatch) -> str:
    assert patch.root is not None
    lines = [patch.root.overview.strip()]
    if patch.children:
        lines.append("")
        for child in patch.children:
            lines.append(f"• {child.title} — {child.hook}")
    return "\n".join(lines).strip()


def apply_initial_map(
    db: Session,
    workspace: Workspace,
    job: Job,
    patch: MapPatch,
    citations: list[dict[str, Any]],
    documents: list[Document],
) -> dict[str, Any]:
    """Persist the initial map in one transaction."""
    assert patch.root is not None
    normalized = normalize_citations(citations, documents)

    try:
        root_node = Node(
            workspace_id=workspace.id,
            parent_id=None,
            title=patch.root.title,
            title_normalized=title_key(patch.root.title),
            hook=patch.root.overview,
            summary=None,
            explanation=None,
            key_points=[],
            suggested_questions=list(patch.suggested_questions),
            depth=0,
            sort_order=0,
            origin="root",
            created_by_job_id=job.id,
        )
        db.add(root_node)
        db.flush()

        child_nodes: list[Node] = []
        for index, child in enumerate(patch.children):
            child_node = Node(
                workspace_id=workspace.id,
                parent_id=root_node.id,
                title=child.title,
                title_normalized=title_key(child.title),
                hook=child.hook,
                summary=None,
                explanation=None,
                key_points=[],
                suggested_questions=list(child.suggested_questions),
                depth=1,
                sort_order=index,
                origin=_determine_origin(workspace.mode, child, normalized),
                created_by_job_id=job.id,
            )
            db.add(child_node)
            child_nodes.append(child_node)
        db.flush()

        source_count = 0
        for node in [root_node, *child_nodes]:
            source_count += _create_sources_for_node(
                db, workspace.id, node, normalized
            )

        db.add(
            MapEvent(
                workspace_id=workspace.id,
                node_id=root_node.id,
                type="initial_map",
                patch=patch.model_dump(mode="json"),
            )
        )
        db.add(
            Message(
                workspace_id=workspace.id,
                node_id=root_node.id,
                role="assistant",
                content=build_guide_message(patch),
                citations=[citation.to_dict() for citation in normalized],
            )
        )

        workspace.graph_version = 1
        workspace.status = "ready"
        workspace.error_message = None
        workspace.updated_at = utcnow()
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "root_node_id": str(root_node.id),
        "node_count": 1 + len(child_nodes),
        "source_count": source_count,
        "graph_version": workspace.graph_version,
    }


def generate_initial_map(
    db: Session,
    workspace: Workspace,
    job: Job,
    sarvam: SarvamService,
) -> dict[str, Any]:
    """Call the builder for an initial map and persist it atomically."""
    existing_root = db.scalars(
        select(Node)
        .where(Node.workspace_id == workspace.id, Node.depth == 0)
        .order_by(Node.created_at)
    ).first()
    if existing_root is not None:
        node_count = (
            db.scalar(
                select(func.count(Node.id)).where(Node.workspace_id == workspace.id)
            )
            or 0
        )
        source_count = (
            db.scalar(
                select(func.count(Source.id)).where(
                    Source.workspace_id == workspace.id
                )
            )
            or 0
        )
        workspace.status = "ready"
        workspace.error_message = None
        workspace.updated_at = utcnow()
        db.commit()
        return {
            "root_node_id": str(existing_root.id),
            "node_count": int(node_count),
            "source_count": int(source_count),
            "graph_version": workspace.graph_version,
            "builder_latency_seconds": 0.0,
        }

    if not workspace.builder_agent_id:
        raise MapBuildError("Workspace has no builder agent provisioned")

    workspace.status = "building_map"
    workspace.error_message = None
    workspace.updated_at = utcnow()
    db.commit()

    documents = list(
        db.scalars(
            select(Document)
            .where(Document.workspace_id == workspace.id)
            .order_by(Document.created_at)
        ).all()
    )

    session_id = sarvam.create_builder_session(
        agent_id=workspace.builder_agent_id,
        title=f"{workspace.title} — initial map",
        end_user_id=str(workspace.user_id),
        metadata={"workspace_id": str(workspace.id), "role": "builder"},
        idempotency_key=(
            f"anveshan-builder-{workspace.id}-initial-{job.id}-attempt-{job.attempts}"
        ),
    )
    prompt = build_initial_prompt(workspace, documents)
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
                f"Builder did not produce a map (skipped: {result.output_skipped})"
            )
        if result.turn_limit:
            kind = result.turn_limit.get("kind") or "limit"
            raise MapBuildError(
                f"Builder hit a turn limit ({kind}) before returning a map"
            )
        raise MapBuildError("Builder returned no structured map output")

    try:
        patch = MapPatch.model_validate(result.structured_output)
    except ValidationError as exc:
        raise MapBuildError(f"Builder output did not match MapPatch: {exc}") from exc

    try:
        patch = validate_initial_patch(patch, workspace)
    except MapValidationError as exc:
        raise MapBuildError(f"Invalid initial map: {exc}") from exc

    summary = apply_initial_map(
        db, workspace, job, patch, result.citations, documents
    )
    summary["builder_latency_seconds"] = elapsed
    summary["citations_count"] = len(result.citations)
    logger.info(
        "Generated initial map for workspace %s in %.2fs (%d nodes, %d sources)",
        workspace.id,
        elapsed,
        summary["node_count"],
        summary["source_count"],
    )
    return summary
