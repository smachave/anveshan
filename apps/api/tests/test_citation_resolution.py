from __future__ import annotations

import uuid
from types import SimpleNamespace

from app.models import Message
from app.services.citation_resolution import extract_cited_sentence
from app.services.jobs import claim_next_job, execute_job
from app.services.provisioning import bootstrap_workspace

HANDLERS = {"bootstrap_workspace": bootstrap_workspace}


def _run_job(job_id, session_factory, fake_sarvam, storage):
    job_uuid = uuid.UUID(str(job_id))
    db = session_factory()
    try:
        claimed = claim_next_job(db)
        assert claimed is not None
        assert claimed.id == job_uuid
    finally:
        db.close()
    execute_job(job_uuid, session_factory, fake_sarvam, storage, HANDLERS)


def _setup_ready_workspace(client, session_factory, storage, fake_sarvam):
    response = client.post(
        "/api/workspaces",
        data={
            "mode": "document",
            "language_code": "en-IN",
            "title": "Test workspace",
        },
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    created = response.json()
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    return created["workspace_id"], snapshot


def _create_message(
    session_factory,
    workspace_id: str,
    content: str,
    citations: list[dict],
    *,
    role: str = "assistant",
) -> str:
    db = session_factory()
    message = Message(
        workspace_id=uuid.UUID(workspace_id),
        role=role,
        content=content,
        citations=citations,
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    message_id = str(message.id)
    db.close()
    return message_id


def _document_citation(document: dict, **overrides) -> dict:
    citation = {
        "cite_id": "kb-1",
        "kind": "document",
        "title": "notes.txt",
        "document_id": document["id"],
        "file_id": document["sarvam_file_id"],
        "location": "Page 2 · p1",
        "page": "2",
        "anchor": "p1",
    }
    citation.update(overrides)
    return citation


def test_resolve_document_citation_uses_citations_get_and_parsed_url(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document, doc_id="doc-1")
    message_id = _create_message(
        session_factory,
        workspace_id,
        "The answer is here [cite:kb-1].",
        [citation],
    )
    fake_sarvam.citation_get_result = SimpleNamespace(
        parsed_url="https://signed.example/citation.md",
        parsed_content_type="text/markdown",
        render_url="https://render.example/1",
    )
    fake_sarvam.parsed_text = "Verbatim chunk text."

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload == {
        "cite_id": "kb-1",
        "kind": "document",
        "title": "notes.txt",
        "location": "Page 2 · p1",
        "excerpt": "Verbatim chunk text.",
        "excerpt_format": "markdown",
        "source_url": None,
        "render_url": "https://render.example/1",
        "available": True,
    }
    assert fake_sarvam.calls_of("get_citation") == [
        {"doc_id": "doc-1", "anchor": "p1"}
    ]
    assert fake_sarvam.calls_of("fetch_text_url")[0]["url"] == (
        "https://signed.example/citation.md"
    )
    assert fake_sarvam.calls_of("search_knowledge_base") == []
    assert fake_sarvam.calls_of("resolve_citation") == []


def test_resolve_document_citation_falls_back_to_kb_search_when_get_fails(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document, doc_id="doc-bad")
    message_id = _create_message(
        session_factory,
        workspace_id,
        "Photosynthesis happens in chloroplasts [cite:kb-1]. Another sentence.",
        [citation],
    )
    fake_sarvam.fail_citation_get = RuntimeError("502")
    fake_sarvam.search_results = SimpleNamespace(
        data=[
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 2, "end": 2},
                "okf_anchors": ["p1"],
                "okf_path": "notes.txt/content.md",
                "content": "Search hit content.",
            }
        ]
    )
    fake_sarvam.citation_resolve_result = SimpleNamespace(
        parsed_url="https://signed.example/chunk.md",
        parsed_content_type="text/markdown",
        render_url="https://render.example/chunk",
    )
    fake_sarvam.parsed_text = "Resolved chunk text."

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["excerpt"] == "Resolved chunk text."
    assert payload["excerpt_format"] == "markdown"
    assert payload["render_url"] == "https://render.example/chunk"
    assert payload["available"] is True

    search_call = fake_sarvam.calls_of("search_knowledge_base")[0]
    assert search_call["query"] == "Photosynthesis happens in chloroplasts."
    assert search_call["collection_ids"] == [snapshot["workspace"]["kb_id"]]
    assert search_call["file_id"] == document["sarvam_file_id"]
    assert search_call["size"] == 5
    resolve_call = fake_sarvam.calls_of("resolve_citation")[0]
    assert resolve_call == {
        "collection_id": snapshot["workspace"]["kb_id"],
        "path": "notes.txt/content.md",
        "anchor": "p1",
    }
    assert fake_sarvam.calls_of("fetch_text_url")[0]["url"] == (
        "https://signed.example/chunk.md"
    )


def test_resolve_document_citation_matches_by_file_page_anchor_and_rejects_mismatches(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document, doc_id="doc-bad")
    message_id = _create_message(
        session_factory,
        workspace_id,
        "The cited sentence [cite:kb-1].",
        [citation],
    )
    fake_sarvam.fail_citation_get = RuntimeError("502")
    fake_sarvam.search_results = SimpleNamespace(
        data=[
            {
                "file_id": "file-other",
                "page_range": {"start": 2, "end": 2},
                "okf_anchors": ["p1"],
                "okf_path": "wrong-file.md",
                "content": "Wrong file.",
            },
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 5, "end": 5},
                "okf_anchors": ["p1"],
                "okf_path": "wrong-page.md",
                "content": "Wrong page.",
            },
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 2, "end": 2},
                "okf_anchors": ["p9"],
                "okf_path": "wrong-anchor.md",
                "content": "Wrong anchor.",
            },
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 2, "end": 2},
                "okf_anchors": ["p1"],
                "okf_path": "right.md",
                "content": "Right content.",
            },
        ]
    )
    fake_sarvam.parsed_text = "Right chunk."

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    assert response.json()["excerpt"] == "Right chunk."
    assert fake_sarvam.calls_of("resolve_citation")[0]["path"] == "right.md"


def test_resolve_document_citation_returns_unavailable_when_no_match(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document)
    message_id = _create_message(
        session_factory,
        workspace_id,
        "The cited sentence [cite:kb-1].",
        [citation],
    )
    fake_sarvam.search_results = SimpleNamespace(
        data=[
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 9, "end": 9},
                "okf_anchors": ["p1"],
                "okf_path": "wrong-page.md",
                "content": "Wrong page.",
            }
        ]
    )

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is False
    assert payload["excerpt"] is None
    assert payload["excerpt_format"] is None
    assert payload["title"] == "notes.txt"
    assert payload["location"] == "Page 2 · p1"
    assert fake_sarvam.calls_of("resolve_citation") == []


def test_resolve_document_citation_falls_back_to_search_hit_content(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document)
    message_id = _create_message(
        session_factory,
        workspace_id,
        "The cited sentence [cite:kb-1].",
        [citation],
    )
    fake_sarvam.search_results = SimpleNamespace(
        data=[
            {
                "file_id": document["sarvam_file_id"],
                "page_range": {"start": 2, "end": 2},
                "okf_anchors": ["p1"],
                "okf_path": "notes.txt/content.md",
                "content": "Fallback hit content.",
            }
        ]
    )
    fake_sarvam.fail_citation_resolve = RuntimeError("resolve failed")

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is True
    assert payload["excerpt"] == "Fallback hit content."
    assert payload["excerpt_format"] == "text"


def test_resolve_document_citation_handles_csv_excerpt(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    citation = _document_citation(document, doc_id="doc-1")
    message_id = _create_message(
        session_factory,
        workspace_id,
        "Table values [cite:kb-1].",
        [citation],
    )
    fake_sarvam.citation_get_result = SimpleNamespace(
        parsed_url="https://signed.example/table.csv",
        parsed_content_type="text/csv",
        render_url=None,
    )
    fake_sarvam.parsed_text = "a,b\n1,2"

    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["excerpt"] == "a,b\n1,2"
    assert payload["excerpt_format"] == "csv"


def test_resolve_web_citation_returns_snippet_without_sarvam_call(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    citation = {
        "cite_id": "web-1",
        "kind": "web",
        "title": "Photosynthesis",
        "url": "https://example.com/photosynthesis",
        "quote": "Plants make food from sunlight.",
    }
    message_id = _create_message(
        session_factory,
        workspace_id,
        "Plants make food [cite:web-1].",
        [citation],
    )
    response = client.get(
        f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/web-1"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["excerpt"] == "Plants make food from sunlight."
    assert payload["excerpt_format"] == "text"
    assert payload["source_url"] == "https://example.com/photosynthesis"
    assert payload["available"] is True
    assert fake_sarvam.calls_of("get_citation") == []
    assert fake_sarvam.calls_of("search_knowledge_base") == []
    assert fake_sarvam.calls_of("resolve_citation") == []
    assert fake_sarvam.calls_of("fetch_text_url") == []


def test_resolve_citation_ownership_and_not_found(
    client, other_client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot["documents"][0]
    message_id = _create_message(
        session_factory,
        workspace_id,
        "The answer [cite:kb-1].",
        [_document_citation(document)],
    )
    url = f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/kb-1"

    assert other_client.get(url).status_code == 404
    assert (
        client.get(
            f"/api/workspaces/{workspace_id}/messages/{uuid.uuid4()}/citations/kb-1"
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/workspaces/{workspace_id}/messages/not-a-uuid/citations/kb-1"
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/workspaces/{workspace_id}/messages/{message_id}/citations/missing"
        ).status_code
        == 404
    )


def test_extract_cited_sentence():
    assert (
        extract_cited_sentence(
            "First sentence. Second [cite:x] sentence.", "x"
        )
        == "Second sentence."
    )
    assert (
        extract_cited_sentence(
            "First sentence [cite:x]. Second sentence.", "x"
        )
        == "First sentence."
    )
    assert (
        extract_cited_sentence(
            "First sentence. [cite:x] Second sentence.", "x"
        )
        == "First sentence."
    )
    assert extract_cited_sentence("No marker here.", "x") is None
