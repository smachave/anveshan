from __future__ import annotations

import logging
import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Document, Message, Workspace
from app.schemas.workspace import CitationResolutionRead
from app.services.sarvam import SarvamService
from app.services.citations import strip_cite_markers

logger = logging.getLogger(__name__)

CITE_MARKER_RE = re.compile(r"\[cite:([^\]]+)\]")
SENTENCE_BOUNDARY_RE = re.compile(r"[.!?](?:\s|$)|\n")


def _field(obj: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        if isinstance(obj, dict):
            if name in obj and obj[name] is not None:
                return obj[name]
        else:
            value = getattr(obj, name, None)
            if value is not None:
                return value
    return default


def _to_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _page_range_pages(page_range: Any) -> set[int]:
    pages: set[int] = set()
    if isinstance(page_range, dict):
        for value in page_range.values():
            if isinstance(value, (list, tuple, set)):
                for item in value:
                    number = _to_int(item)
                    if number is not None:
                        pages.add(number)
            else:
                number = _to_int(value)
                if number is not None:
                    pages.add(number)
    elif isinstance(page_range, (list, tuple, set)):
        for item in page_range:
            number = _to_int(item)
            if number is not None:
                pages.add(number)
    return pages


def _hit_pages(hit: Any) -> set[int]:
    pages = _page_range_pages(_field(hit, "page_range", "pageRange"))
    regions = _field(hit, "regions") or []
    if isinstance(regions, list):
        for region in regions:
            number = _to_int(_field(region, "page"))
            if number is not None:
                pages.add(number)
    return pages


def _hit_anchors(hit: Any) -> set[str]:
    anchors: set[str] = set()
    okf_anchors = _field(hit, "okf_anchors", "okfAnchors") or []
    if isinstance(okf_anchors, list):
        for anchor in okf_anchors:
            if isinstance(anchor, str) and anchor.strip():
                anchors.add(anchor.strip())
    regions = _field(hit, "regions") or []
    if isinstance(regions, list):
        for region in regions:
            anchor = _field(region, "anchor")
            if isinstance(anchor, str) and anchor.strip():
                anchors.add(anchor.strip())
    return anchors


def _page_matches(page: int, pages: set[int]) -> bool:
    if page in pages:
        return True
    return bool(pages) and min(pages) <= page <= max(pages)


def _hit_match_score(
    hit: Any,
    citation: dict[str, Any],
    expected_file_id: str | None,
) -> int | None:
    hit_file_id = _field(hit, "file_id", "fileId")
    if expected_file_id:
        if not hit_file_id or str(hit_file_id) != expected_file_id:
            return None
    elif hit_file_id and citation.get("file_id"):
        if str(hit_file_id) != str(citation.get("file_id")):
            return None

    score = 0
    citation_page = _to_int(citation.get("page"))
    if citation_page is not None:
        pages = _hit_pages(hit)
        if pages:
            if not _page_matches(citation_page, pages):
                return None
            score += 2

    citation_anchor = citation.get("anchor")
    if isinstance(citation_anchor, str) and citation_anchor.strip():
        anchors = _hit_anchors(hit)
        if anchors:
            if citation_anchor.strip() not in anchors:
                return None
            score += 3
    return score


def _select_best_hit(
    hits: list[Any],
    citation: dict[str, Any],
    expected_file_id: str | None,
) -> Any | None:
    best_hit: Any | None = None
    best_score = -1
    for hit in hits:
        score = _hit_match_score(hit, citation, expected_file_id)
        if score is None:
            continue
        if score > best_score:
            best_hit = hit
            best_score = score
    return best_hit


def extract_cited_sentence(content: str, cite_id: str) -> str | None:
    """Return the sentence containing ``[cite:<cite_id>]`` with markers stripped."""
    if not content or not cite_id:
        return None
    for match in CITE_MARKER_RE.finditer(content):
        if match.group(1).strip() != cite_id:
            continue
        start = match.start()
        end = match.end()
        left = content[:start]
        trimmed_left = left.rstrip()
        marker_after_punctuation = trimmed_left.endswith((".", "!", "?"))
        if marker_after_punctuation:
            search_left = trimmed_left[:-1]
            sentence_end = len(trimmed_left)
        else:
            search_left = left
            right = content[end:]
            next_boundary = SENTENCE_BOUNDARY_RE.search(right)
            sentence_end = (
                end + next_boundary.start() + 1 if next_boundary else len(content)
            )
        boundary = max(
            search_left.rfind("."),
            search_left.rfind("!"),
            search_left.rfind("?"),
            search_left.rfind("\n"),
        )
        sentence_start = boundary + 1 if boundary != -1 else 0
        sentence = strip_cite_markers(content[sentence_start:sentence_end])
        sentence = " ".join(sentence.split())
        if sentence:
            return sentence
    return None


def _previous_user_question(
    db: Session, workspace: Workspace, message: Message
) -> str | None:
    content = db.scalars(
        select(Message.content)
        .where(
            Message.workspace_id == workspace.id,
            Message.role == "user",
            Message.created_at <= message.created_at,
        )
        .order_by(Message.created_at.desc())
        .limit(1)
    ).first()
    if isinstance(content, str) and content.strip():
        return content.strip()
    return None


def _extract_hits(results: Any) -> list[Any]:
    if isinstance(results, list):
        return results
    data = _field(results, "data")
    if isinstance(data, list):
        return data
    return []


def _excerpt_format(content_type: Any) -> str:
    value = str(content_type or "").lower()
    if "csv" in value:
        return "csv"
    if "markdown" in value or value in ("text/md", "md"):
        return "markdown"
    return "text"


def _fetch_resolved(
    sarvam: SarvamService, resolved: Any
) -> tuple[str | None, str | None, str | None]:
    parsed_url = _field(resolved, "parsed_url", "parsedUrl")
    content_type = _field(resolved, "parsed_content_type", "parsedContentType")
    render_url = _field(resolved, "render_url", "renderUrl")
    render = render_url if isinstance(render_url, str) and render_url else None
    if not isinstance(parsed_url, str) or not parsed_url:
        return None, None, render
    try:
        text = sarvam.fetch_text_url(parsed_url)
    except Exception as exc:  # noqa: BLE001 - surfaced as unavailable excerpt
        logger.warning("Failed to fetch parsed citation excerpt: %s", exc)
        return None, None, render
    if not isinstance(text, str) or not text.strip():
        return None, None, render
    return text.strip(), _excerpt_format(content_type), render


def resolve_citation_excerpt(
    db: Session,
    workspace: Workspace,
    message: Message,
    citation: dict[str, Any],
    sarvam: SarvamService,
) -> CitationResolutionRead:
    cite_id = str(citation.get("cite_id") or "")
    kind = str(citation.get("kind") or "document")
    title = str(citation.get("title") or citation.get("url") or "Source")
    location_value = citation.get("location")
    location = location_value if isinstance(location_value, str) else None

    if kind == "web":
        excerpt_value = citation.get("quote") or citation.get("snippet")
        excerpt = (
            excerpt_value.strip()
            if isinstance(excerpt_value, str) and excerpt_value.strip()
            else None
        )
        source_url = citation.get("url")
        return CitationResolutionRead(
            cite_id=cite_id,
            kind="web",
            title=title,
            location=location,
            excerpt=excerpt,
            excerpt_format="text" if excerpt else None,
            source_url=source_url if isinstance(source_url, str) else None,
            available=bool(excerpt),
        )

    collection_id = workspace.kb_id or citation.get("collection_id")
    if not isinstance(collection_id, str) or not collection_id:
        return CitationResolutionRead(
            cite_id=cite_id,
            kind="document",
            title=title,
            location=location,
            available=False,
        )

    document: Document | None = None
    document_id = citation.get("document_id")
    if isinstance(document_id, str) and document_id:
        try:
            document = db.get(Document, uuid.UUID(document_id))
        except (ValueError, TypeError):
            document = None
    expected_file_id = citation.get("file_id") or (
        document.sarvam_file_id if document else None
    )
    if not isinstance(expected_file_id, str) or not expected_file_id:
        expected_file_id = None
    anchor_value = citation.get("anchor")
    anchor = anchor_value if isinstance(anchor_value, str) and anchor_value else None
    path_value = citation.get("path")
    path = path_value if isinstance(path_value, str) and path_value else None
    doc_id_value = citation.get("doc_id")
    doc_id = doc_id_value if isinstance(doc_id_value, str) and doc_id_value else None

    render_url: str | None = None

    if doc_id:
        try:
            resolved = sarvam.get_citation(doc_id, anchor=anchor)
        except Exception as exc:  # noqa: BLE001 - fall back to KB search
            logger.warning("citations.get failed for %s: %s", doc_id, exc)
            resolved = None
        if resolved is not None:
            excerpt, excerpt_format, render_url = _fetch_resolved(sarvam, resolved)
            if excerpt:
                return CitationResolutionRead(
                    cite_id=cite_id,
                    kind="document",
                    title=title,
                    location=location,
                    excerpt=excerpt,
                    excerpt_format=excerpt_format,
                    render_url=render_url,
                    available=True,
                )
            if not path:
                resolved_path = _field(resolved, "okf_path", "okfPath")
                if isinstance(resolved_path, str) and resolved_path:
                    path = resolved_path

    hit: Any | None = None
    if not path:
        query = extract_cited_sentence(message.content or "", cite_id)
        if not query:
            query = _previous_user_question(db, workspace, message)
        if not query:
            query = title
        try:
            results = sarvam.search_knowledge_base(
                query=query,
                collection_ids=[collection_id],
                file_id=expected_file_id,
                size=5,
            )
            hits = _extract_hits(results)
            hit = _select_best_hit(hits, citation, expected_file_id)
        except Exception as exc:  # noqa: BLE001 - surfaced as unavailable excerpt
            logger.warning("KB search failed for citation %s: %s", cite_id, exc)
            hit = None
        if hit is not None:
            hit_path = _field(hit, "okf_path", "okfPath")
            if isinstance(hit_path, str) and hit_path:
                path = hit_path

    if path:
        try:
            resolved = sarvam.resolve_citation(
                collection_id=collection_id,
                path=path,
                anchor=anchor,
            )
        except Exception as exc:  # noqa: BLE001 - fall back to search hit
            logger.warning("citations.resolve failed for %s: %s", path, exc)
            resolved = None
        if resolved is not None:
            excerpt, excerpt_format, render_url = _fetch_resolved(sarvam, resolved)
            if excerpt:
                return CitationResolutionRead(
                    cite_id=cite_id,
                    kind="document",
                    title=title,
                    location=location,
                    excerpt=excerpt,
                    excerpt_format=excerpt_format,
                    render_url=render_url,
                    available=True,
                )

    if hit is not None:
        content = _field(hit, "content")
        if isinstance(content, str) and content.strip():
            return CitationResolutionRead(
                cite_id=cite_id,
                kind="document",
                title=title,
                location=location,
                excerpt=content.strip(),
                excerpt_format="text",
                render_url=render_url,
                available=True,
            )

    return CitationResolutionRead(
        cite_id=cite_id,
        kind="document",
        title=title,
        location=location,
        excerpt=None,
        excerpt_format=None,
        render_url=render_url,
        available=False,
    )
