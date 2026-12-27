from __future__ import annotations

import json
import uuid
from datetime import timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sarvam_managed_agents._compose.output import output_schema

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
from app.schemas.map import MapPatch
from app.services.citations import normalize_citations, resolve_ref_kinds
from app.services.jobs import claim_next_job, execute_job
from app.services.map_builder import (
    MapValidationError,
    build_outline,
    validate_initial_patch,
)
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


def _create_document_workspace(client, mode="document"):
    response = client.post(
        "/api/workspaces",
        data={"mode": mode, "language_code": "en-IN", "title": "Test workspace"},
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    return response.json()


def _child(title: str, hook: str = "A hook") -> dict:
    return {
        "title": title,
        "hook": hook,
        "suggested_questions": ["A question?"],
        "source_refs": [{"ref": "notes.txt", "quote": None}],
    }


def _patch_dict(*, children: list[dict] | None = None, **overrides) -> dict:
    if children is None:
        children = [_child(f"Branch {index}") for index in range(1, 5)]
    data = {
        "action": "initial",
        "target_node_id": None,
        "root": {"title": "Root", "overview": "Root overview."},
        "target_explanation": None,
        "target_summary": None,
        "key_points": [],
        "children": children,
        "suggested_questions": ["What first?"],
    }
    data.update(overrides)
    return data


def _workspace() -> Workspace:
    return Workspace(
        user_id=uuid.uuid4(),
        title="Test workspace",
        mode="document",
        status="queued",
        language_code="en-IN",
    )


def test_map_patch_schema_is_compact_and_supported():
    schema = output_schema(MapPatch)
    size = len(
        json.dumps(schema, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    )
    assert schema["type"] == "object"
    assert size < 16 * 1024


def test_validate_initial_patch_accepts_valid_patch():
    patch = MapPatch.model_validate(_patch_dict())
    normalized = validate_initial_patch(patch, _workspace())
    assert normalized.action == "initial"
    assert normalized.target_node_id is None
    assert normalized.root is not None
    assert normalized.root.title == "Root"
    assert normalized.target_explanation is None
    assert normalized.key_points == []
    assert len(normalized.children) == 4


def test_validate_initial_patch_rejects_fewer_than_three_children():
    patch = MapPatch.model_validate(
        _patch_dict(children=[_child("One"), _child("Two")])
    )
    with pytest.raises(MapValidationError, match="at least 3"):
        validate_initial_patch(patch, _workspace())


def test_map_patch_rejects_more_than_six_children():
    children = [_child(f"Branch {index}") for index in range(7)]
    with pytest.raises(ValidationError):
        MapPatch.model_validate(_patch_dict(children=children))


def test_validate_initial_patch_rejects_missing_root():
    patch = MapPatch.model_validate(_patch_dict(root=None))
    with pytest.raises(MapValidationError, match="root"):
        validate_initial_patch(patch, _workspace())


def test_validate_initial_patch_rejects_target_explanation():
    patch = MapPatch.model_validate(
        _patch_dict(target_explanation="Should not be here")
    )
    with pytest.raises(MapValidationError, match="target_explanation"):
        validate_initial_patch(patch, _workspace())


def test_validate_initial_patch_rejects_target_summary():
    patch = MapPatch.model_validate(
        _patch_dict(target_summary="Should not be here")
    )
    with pytest.raises(MapValidationError, match="target_summary"):
        validate_initial_patch(patch, _workspace())


def test_validate_initial_patch_rejects_wrong_action_and_key_points():
    patch = MapPatch.model_validate(_patch_dict(action="expand"))
    with pytest.raises(MapValidationError, match="action"):
        validate_initial_patch(patch, _workspace())

    patch = MapPatch.model_validate(_patch_dict(key_points=["point"]))
    with pytest.raises(MapValidationError, match="key_points"):
        validate_initial_patch(patch, _workspace())

    patch = MapPatch.model_validate(_patch_dict(target_node_id="node-1"))
    with pytest.raises(MapValidationError, match="target_node_id"):
        validate_initial_patch(patch, _workspace())


def test_validate_initial_patch_drops_duplicate_and_parent_titles():
    children = [
        _child("  Branch   A "),
        _child("branch a"),
        _child("Root"),
        _child("Branch B"),
        _child("Branch C"),
    ]
    patch = MapPatch.model_validate(_patch_dict(children=children))
    normalized = validate_initial_patch(patch, _workspace())
    assert [child.title for child in normalized.children] == [
        "Branch A",
        "Branch B",
        "Branch C",
    ]

    # Dropping duplicates can leave fewer than 3 branches, which must fail.
    children = [_child("Branch A"), _child("branch a"), _child("Branch B")]
    patch = MapPatch.model_validate(_patch_dict(children=children))
    with pytest.raises(MapValidationError, match="unique branches"):
        validate_initial_patch(patch, _workspace())


def test_build_outline_extracts_headings_and_first_sentences():
    markdown = """# Chapter One

First sentence of chapter one. Second sentence should not appear.

## Section A

First sentence of section A. Another sentence.

# Chapter Two

First sentence of chapter two.
"""
    outline, truncated = build_outline(markdown)
    assert truncated is False
    assert "# Chapter One" in outline
    assert "First sentence of chapter one." in outline
    assert "Second sentence should not appear" not in outline
    assert "## Section A" in outline
    assert "First sentence of section A." in outline
    assert "# Chapter Two" in outline
    assert "First sentence of chapter two." in outline

    capped, was_truncated = build_outline(markdown, max_chars=40)
    assert was_truncated is True
    assert len(capped) <= 40


def test_build_outline_without_headings_uses_paragraphs():
    markdown = "First paragraph sentence. More text.\n\nSecond paragraph sentence."
    outline, truncated = build_outline(markdown)
    assert truncated is False
    assert "First paragraph sentence." in outline
    assert "Second paragraph sentence." in outline
    assert "More text" not in outline


def test_normalize_citations_handles_kb_web_and_malformed_urls():
    workspace_id = uuid.uuid4()
    document = Document(
        id=uuid.uuid4(),
        workspace_id=workspace_id,
        filename="notes.txt",
        mime_type="text/plain",
        size_bytes=10,
        sha256="0" * 64,
        storage_key="key",
        sarvam_file_id="file-1",
        status="ready",
    )
    citations = [
        {
            "cite_id": "kb-1",
            "type": "kb",
            "fileId": "file-1",
            "label": "notes.txt",
            "page": 2,
            "anchor": "p1",
        },
        {
            "cite_id": "kb-2",
            "type": "kb-tree",
            "path": "notes.txt/content.md",
            "label": "content.md",
            "page": 1,
        },
        {
            "cite_id": "web-1",
            "type": "web",
            "url": "https://example.com/a",
            "title": "Example",
            "snippet": "A snippet.",
        },
        {
            "cite_id": "web-bad",
            "type": "web",
            "url": "not a url",
            "title": "Bad",
        },
        {
            "cite_id": "web-js",
            "type": "web",
            "url": "javascript:alert(1)",
            "title": "Bad scheme",
        },
    ]
    normalized = normalize_citations(citations, [document])
    assert len(normalized) == 3
    assert normalized[0].kind == "document"
    assert normalized[0].document_id == document.id
    assert normalized[0].title == "notes.txt"
    assert normalized[0].location == "Page 2 · p1"
    assert normalized[1].kind == "document"
    assert normalized[1].document_id == document.id
    assert normalized[1].title == "notes.txt"
    assert normalized[2].kind == "web"
    assert normalized[2].url == "https://example.com/a"
    assert normalized[2].quote == "A snippet."

    has_document, has_web = resolve_ref_kinds(
        [
            {"ref": "notes.txt"},
            {"ref": "https://example.com/a"},
        ],
        normalized,
    )
    assert has_document is True
    assert has_web is True


def test_initial_map_persistence_creates_root_children_sources_event_and_message(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    assert workspace.status == "ready"
    assert workspace.graph_version == 1

    nodes = list(
        db.scalars(
            select(Node)
            .where(Node.workspace_id == workspace.id)
            .order_by(Node.depth, Node.sort_order)
        ).all()
    )
    assert len(nodes) == 5
    root = nodes[0]
    children = nodes[1:]
    assert root.depth == 0 and root.parent_id is None and root.origin == "root"
    assert all(child.depth == 1 for child in children)
    assert all(child.parent_id == root.id for child in children)
    assert all(child.explored_at is None for child in children)

    sources = list(
        db.scalars(select(Source).where(Source.workspace_id == workspace.id)).all()
    )
    assert len(sources) == 5
    assert {source.node_id for source in sources} == {node.id for node in nodes}
    assert all(source.verified for source in sources)

    map_events = list(
        db.scalars(
            select(MapEvent).where(MapEvent.workspace_id == workspace.id)
        ).all()
    )
    assert len(map_events) == 1
    assert map_events[0].type == "initial_map"
    assert map_events[0].node_id == root.id
    assert map_events[0].patch["action"] == "initial"
    assert len(map_events[0].patch["children"]) == 4

    messages = list(
        db.scalars(
            select(Message).where(Message.workspace_id == workspace.id)
        ).all()
    )
    assert len(messages) == 1
    assert messages[0].role == "assistant"
    assert messages[0].node_id == root.id
    assert messages[0].citations
    db.close()

    # Reloading the snapshot restores the same map.
    first = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    second = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert [node["id"] for node in first["nodes"]] == [
        node["id"] for node in second["nodes"]
    ]
    assert first["workspace"]["node_count"] == 5
    assert len(first["sources"]) == 5


def test_list_workspaces_includes_node_count(client, session_factory, storage, fake_sarvam):
    created = _create_document_workspace(client)
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    listing = client.get("/api/workspaces").json()
    assert listing[0]["node_count"] == 5


def test_failed_builder_call_leaves_no_partial_nodes(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    job.max_attempts = 1
    db.commit()
    db.close()

    fake_sarvam.fail_builder_turn = RuntimeError("builder exploded")
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    job = db.get(Job, uuid.UUID(created["job_id"]))
    assert job.status == "failed"
    assert workspace.status == "error"
    assert "builder exploded" in workspace.error_message
    assert db.scalars(select(Node).where(Node.workspace_id == workspace.id)).all() == []
    assert (
        db.scalars(select(Source).where(Source.workspace_id == workspace.id)).all()
        == []
    )
    assert (
        db.scalars(
            select(MapEvent).where(MapEvent.workspace_id == workspace.id)
        ).all()
        == []
    )
    assert (
        db.scalars(
            select(Message).where(Message.workspace_id == workspace.id)
        ).all()
        == []
    )
    db.close()


def test_invalid_builder_patch_leaves_no_partial_nodes(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    job.max_attempts = 1
    db.commit()
    db.close()

    fake_sarvam.builder_output = _patch_dict(
        children=[_child("Only one"), _child("Only two")]
    )
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    assert workspace.status == "error"
    assert "Invalid initial map" in workspace.error_message
    assert db.scalars(select(Node).where(Node.workspace_id == workspace.id)).all() == []
    db.close()


def test_builder_skipped_output_marks_workspace_error(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    job.max_attempts = 1
    db.commit()
    db.close()

    fake_sarvam.builder_output = None
    fake_sarvam.builder_output_skipped = "limit"
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    assert workspace.status == "error"
    assert "skipped: limit" in workspace.error_message
    assert db.scalars(select(Node).where(Node.workspace_id == workspace.id)).all() == []
    db.close()


def test_failed_builder_retries_then_succeeds(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    fake_sarvam.fail_builder_turn = RuntimeError("temporary builder failure")
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    assert job.status == "queued"
    assert job.attempts == 1
    assert workspace.status == "building_map"
    assert db.scalars(select(Node).where(Node.workspace_id == workspace.id)).all() == []
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()

    fake_sarvam.fail_builder_turn = None
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    workspace = db.get(Workspace, uuid.UUID(created["workspace_id"]))
    assert job.status == "done"
    assert workspace.status == "ready"
    assert len(workspace.nodes) == 5
    assert len(fake_sarvam.calls_of("create_builder_session")) == 2
    assert len(fake_sarvam.calls_of("run_structured_turn")) == 2
    db.close()


def test_outline_fetch_failure_continues_with_kb_alone(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    fake_sarvam.fail_parsed_markdown = RuntimeError("parse failed")
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["documents"][0]["parsed_outline"] is None
    builder_turn_call = fake_sarvam.calls_of("run_structured_turn")[0]
    assert "Document outline" not in builder_turn_call["input"]


def test_retry_endpoint_reenqueues_bootstrap(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    db = session_factory()
    job = db.get(Job, uuid.UUID(created["job_id"]))
    job.max_attempts = 1
    db.commit()
    db.close()

    fake_sarvam.fail_builder_turn = RuntimeError("builder exploded")
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "error"

    retried = client.post(f"/api/workspaces/{created['workspace_id']}/retry")
    assert retried.status_code == 202
    retry_job_id = retried.json()["job_id"]
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "queued"
    assert snapshot["workspace"]["error_message"] is None
    assert snapshot["active_job"]["id"] == retry_job_id
    assert snapshot["active_job"]["type"] == "bootstrap_workspace"

    # A second retry while the job is active returns 409.
    conflict = client.post(f"/api/workspaces/{created['workspace_id']}/retry")
    assert conflict.status_code == 409

    fake_sarvam.fail_builder_turn = None
    _run_job(retry_job_id, session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert len(snapshot["nodes"]) == 5

    # Ready workspaces cannot be retried.
    bad = client.post(f"/api/workspaces/{created['workspace_id']}/retry")
    assert bad.status_code == 400
