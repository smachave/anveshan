from __future__ import annotations

import json
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.models import Document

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


def rewrite_cite_markers(
    text: str,
    resolver: Callable[[str], str | None],
) -> str:
    """Rewrite known ``[cite:<ref>]`` markers to resolved ids and drop unknowns."""
    if not text:
        return ""

    def replace(match: re.Match[str]) -> str:
        prefix = match.group(1)
        ref = match.group(2).strip()
        resolved = resolver(ref) if ref else None
        if not resolved:
            return ""
        return f"{prefix}[cite:{resolved}]"

    cleaned = re.sub(r"([ \t]*)\[cite:([^\]]*)\]", replace, text)
    cleaned = re.sub(r"[ \t]*\[cite:[^\]]*$", "", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r" +([.,;:!?])", r"\1", cleaned)
    return cleaned.strip()


@dataclass(frozen=True)
class NormalizedCitation:
    cite_id: str | None
    type: str | None
    kind: str  # "document" | "web"
    title: str
    url: str | None
    document_id: uuid.UUID | None
    location: str | None
    quote: str | None
    aliases: tuple[str, ...] = field(default_factory=tuple)
    file_id: str | None = None
    doc_id: str | None = None
    collection_id: str | None = None
    anchor: str | None = None
    page: str | None = None
    path: str | None = None

    def dedupe_key(self) -> tuple[str, str, str, str, str]:
        return (
            self.kind,
            (self.url or "").lower(),
            self.title.strip().lower(),
            (self.location or "").lower(),
            (self.quote or "").strip().lower(),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "cite_id": self.cite_id,
            "type": self.type,
            "kind": self.kind,
            "title": self.title,
            "url": self.url,
            "document_id": str(self.document_id) if self.document_id else None,
            "location": self.location,
            "quote": self.quote,
            "file_id": self.file_id,
            "doc_id": self.doc_id,
            "collection_id": self.collection_id,
            "anchor": self.anchor,
            "page": self.page,
            "path": self.path,
        }


def _clean_text(value: Any, *, max_length: int | None = None) -> str:
    if value is None:
        return ""
    text = " ".join(str(value).split())
    if max_length is not None and len(text) > max_length:
        text = text[:max_length].rstrip()
    return text


def _optional_str(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def validate_http_url(value: Any) -> str | None:
    """Return a cleaned http(s) URL, or None when the value is malformed."""
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if not candidate or any(ch.isspace() for ch in candidate):
        return None
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return candidate


def dedupe_citations(citations: list[Any]) -> list[dict[str, Any]]:
    """Merge citation dicts by cite_id (filling gaps) and drop exact duplicates."""
    merged_by_id: dict[str, dict[str, Any]] = {}
    result: list[dict[str, Any]] = []
    seen_content: set[str] = set()

    for citation in citations:
        if not isinstance(citation, dict):
            continue
        cite_id = citation.get("cite_id")
        if isinstance(cite_id, str) and cite_id.strip():
            key = cite_id.strip()
            if key in merged_by_id:
                existing = merged_by_id[key]
                for field_name, value in citation.items():
                    if value not in (None, "", [], {}) and existing.get(field_name) in (
                        None,
                        "",
                        [],
                        {},
                    ):
                        existing[field_name] = value
                continue
            merged = dict(citation)
            merged_by_id[key] = merged
            result.append(merged)
            continue

        content_key = json.dumps(
            {
                name: citation.get(name)
                for name in (
                    "type",
                    "url",
                    "title",
                    "label",
                    "path",
                    "filename",
                    "page",
                    "anchor",
                    "snippet",
                    "fileId",
                    "docId",
                    "collectionId",
                    "path",
                )
            },
            sort_keys=True,
            ensure_ascii=False,
            default=str,
        )
        if content_key in seen_content:
            continue
        seen_content.add(content_key)
        result.append(dict(citation))
    return result


def _match_document(raw: dict[str, Any], documents: list[Document]) -> uuid.UUID | None:
    if not documents:
        return None

    ids = [raw.get("fileId"), raw.get("docId")]
    for document in documents:
        if document.sarvam_file_id and any(
            str(value) == document.sarvam_file_id for value in ids if value
        ):
            return document.id

    candidates = [
        raw.get(name)
        for name in ("path", "label", "filename", "title")
        if isinstance(raw.get(name), str) and raw.get(name).strip()
    ]
    for document in documents:
        filename = document.filename.strip().lower()
        if not filename:
            continue
        stem = Path(filename).stem
        for candidate in candidates:
            value = candidate.strip().lower()
            if (
                value == filename
                or value == stem
                or value.startswith(filename + "/")
                or value.endswith("/" + filename)
            ):
                return document.id

    if len(documents) == 1:
        return documents[0].id
    return None


def _build_location(raw: dict[str, Any]) -> str | None:
    parts: list[str] = []
    page = raw.get("page")
    if page is not None and str(page).strip():
        parts.append(f"Page {page}")
    anchor = raw.get("anchor")
    if anchor is not None and str(anchor).strip():
        parts.append(str(anchor).strip())
    location = " · ".join(parts)
    return location[:500] or None


def _aliases(raw: dict[str, Any], *, url: str | None, title: str) -> tuple[str, ...]:
    values: list[str] = []
    for name in ("url", "title", "label", "filename", "path", "cite_id"):
        value = raw.get(name)
        if isinstance(value, str) and value.strip():
            values.append(value.strip().lower())
    if url:
        values.append(url.lower())
    if title:
        values.append(title.lower())
    # Also allow matching a document filename against a nested path like
    # "sample_a.txt/content.md".
    for value in list(values):
        if "/" in value and not value.startswith(("http://", "https://")):
            head = value.split("/", 1)[0]
            if head:
                values.append(head)
            basename = value.rsplit("/", 1)[-1]
            if basename:
                values.append(basename)
    return tuple(dict.fromkeys(values))


def normalize_citations(
    citations: list[Any],
    documents: list[Document],
) -> list[NormalizedCitation]:
    """Turn raw Sarvam citations into verified source records."""
    normalized: list[NormalizedCitation] = []
    seen: set[tuple[str, str, str, str, str]] = set()

    for raw in dedupe_citations(citations):
        raw_type = raw.get("type")
        raw_url = raw.get("url")
        has_url_field = "url" in raw and raw_url not in (None, "")
        is_web = raw_type == "web" or has_url_field

        if is_web:
            url = validate_http_url(raw_url)
            if url is None:
                # Drop malformed web URLs rather than inventing or storing them.
                continue
            title = _clean_text(raw.get("title"), max_length=500) or url
            quote = _clean_text(raw.get("snippet") or raw.get("quote"), max_length=4000) or None
            item = NormalizedCitation(
                cite_id=str(raw.get("cite_id")) if raw.get("cite_id") is not None else None,
                type=str(raw_type) if raw_type is not None else None,
                kind="web",
                title=title,
                url=url,
                document_id=None,
                location=None,
                quote=quote,
                aliases=_aliases(raw, url=url, title=title),
            )
        else:
            label = (
                raw.get("label")
                or raw.get("filename")
                or raw.get("title")
                or raw.get("path")
                or "Document"
            )
            title = _clean_text(label, max_length=500) or "Document"
            document_id = _match_document(raw, documents)
            if document_id is not None:
                matched = next(
                    (document for document in documents if document.id == document_id),
                    None,
                )
                if matched is not None and matched.filename.strip():
                    title = _clean_text(matched.filename, max_length=500)
            item = NormalizedCitation(
                cite_id=str(raw.get("cite_id")) if raw.get("cite_id") is not None else None,
                type=str(raw_type) if raw_type is not None else None,
                kind="document",
                title=title,
                url=None,
                document_id=document_id,
                location=_build_location(raw),
                quote=_clean_text(raw.get("quote") or raw.get("snippet"), max_length=4000)
                or None,
                aliases=_aliases(raw, url=None, title=title),
                file_id=_optional_str(raw.get("fileId") or raw.get("file_id")),
                doc_id=_optional_str(raw.get("docId") or raw.get("doc_id")),
                collection_id=_optional_str(
                    raw.get("collectionId") or raw.get("collection_id")
                ),
                anchor=_optional_str(raw.get("anchor")),
                page=_optional_str(raw.get("page")),
                path=_optional_str(raw.get("path")),
            )

        key = item.dedupe_key()
        if key in seen:
            continue
        seen.add(key)
        normalized.append(item)

    return normalized


def _ref_matches_alias(ref: str, alias: str) -> bool:
    if not ref or not alias:
        return False
    if ref == alias:
        return True
    if ref.startswith(("http://", "https://")) or alias.startswith(("http://", "https://")):
        return ref.rstrip("/") == alias.rstrip("/")
    if alias.startswith(ref + "/") or ref.startswith(alias + "/"):
        return True
    if "/" in alias and alias.rsplit("/", 1)[-1] == ref:
        return True
    if "/" in ref and ref.rsplit("/", 1)[-1] == alias:
        return True
    return False


def resolve_ref_kinds(
    source_refs: list[Any],
    citations: list[NormalizedCitation],
) -> tuple[bool, bool]:
    """Return (has_document, has_web) for source_refs resolved against citations."""
    has_document = False
    has_web = False
    for source_ref in source_refs:
        ref = getattr(source_ref, "ref", None)
        if ref is None and isinstance(source_ref, dict):
            ref = source_ref.get("ref")
        if not isinstance(ref, str):
            continue
        normalized_ref = ref.strip().lower()
        if not normalized_ref:
            continue
        for citation in citations:
            if any(_ref_matches_alias(normalized_ref, alias) for alias in citation.aliases):
                if citation.kind == "web":
                    has_web = True
                else:
                    has_document = True
    return has_document, has_web


def find_citation_for_ref(
    ref: str,
    citations: list[NormalizedCitation],
) -> NormalizedCitation | None:
    """Return the first citation whose aliases match a document filename or URL."""
    normalized_ref = ref.strip().lower()
    if not normalized_ref:
        return None
    for citation in citations:
        if any(
            _ref_matches_alias(normalized_ref, alias)
            for alias in citation.aliases
        ):
            return citation
    return None


def select_citations_for_refs(
    source_refs: list[Any],
    citations: list[NormalizedCitation],
) -> list[NormalizedCitation]:
    """Return citations whose aliases match any of the given source_refs."""
    matched: list[NormalizedCitation] = []
    seen: set[int] = set()
    for source_ref in source_refs:
        ref = getattr(source_ref, "ref", None)
        if ref is None and isinstance(source_ref, dict):
            ref = source_ref.get("ref")
        if not isinstance(ref, str):
            continue
        normalized_ref = ref.strip().lower()
        if not normalized_ref:
            continue
        for citation in citations:
            if id(citation) in seen:
                continue
            if any(
                _ref_matches_alias(normalized_ref, alias)
                for alias in citation.aliases
            ):
                seen.add(id(citation))
                matched.append(citation)
    return matched
