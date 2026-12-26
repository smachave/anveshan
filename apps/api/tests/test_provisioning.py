from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select

from app.models import Job, SarvamSession, Workspace, utcnow
from app.schemas.map import MapPatch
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


def _create_document_workspace(client, mode="document"):
    response = client.post(
        "/api/workspaces",
        data={"mode": mode, "language_code": "en-IN", "title": "Test workspace"},
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    return response.json()


def test_document_workspace_provisioning(client, session_factory, storage, fake_sarvam):
    created = _create_document_workspace(client)
    workspace_id = created["workspace_id"]
    job_id = created["job_id"]

    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    workspace = snapshot["workspace"]
    assert workspace["status"] == "ready"
    assert workspace["kb_id"] == "kb-1"
    assert workspace["builder_agent_id"] == "agent-1"
    assert workspace["builder_version"] == 1
    assert workspace["tutor_agent_id"] == "agent-2"
    assert workspace["tutor_version"] == 1
    assert workspace["error_message"] is None
    assert workspace["graph_version"] == 1
    assert workspace["node_count"] == 5
    assert snapshot["active_job"] is None
    assert snapshot["session"]["session_id"] == "session-1"
    assert snapshot["session"]["status"] == "active"
    assert snapshot["session"]["agent_version"] == 1
    assert snapshot["documents"][0]["status"] == "ready"
    assert snapshot["documents"][0]["sarvam_file_id"] == "file-1"
    assert snapshot["documents"][0]["parsed_outline"]["text"].startswith("# Notes")
    assert not (storage.base_dir / snapshot["documents"][0]["storage_key"]).exists()
    assert {notice["type"] for notice in snapshot["notices"]} == {"source_added", "info"}

    nodes = snapshot["nodes"]
    assert len(nodes) == 5
    root = next(node for node in nodes if node["depth"] == 0)
    children = [node for node in nodes if node["depth"] == 1]
    assert root["origin"] == "root"
    assert root["title"] == "Test workspace"
    assert root["hook"] == "An overview of the test workspace."
    assert root["suggested_questions"] == ["What should I learn first?"]
    assert [child["title"] for child in children] == [
        "Branch One",
        "Branch Two",
        "Branch Three",
        "Branch Four",
    ]
    assert all(child["parent_id"] == root["id"] for child in children)
    assert all(child["origin"] == "document" for child in children)
    assert children[0]["hook"] == "First branch hook"
    assert children[0]["suggested_questions"] == ["What is branch one?"]
    assert all(node["explored_at"] is None for node in nodes)

    assert len(snapshot["sources"]) == 5  # root + 4 branches
    assert all(source["kind"] == "document" for source in snapshot["sources"])
    assert all(source["verified"] is True for source in snapshot["sources"])
    assert all(source["title"] == "notes.txt" for source in snapshot["sources"])
    assert all(source["location"] == "Page 1" for source in snapshot["sources"])

    assert len(snapshot["messages"]) == 1
    guide = snapshot["messages"][0]
    assert guide["role"] == "assistant"
    assert guide["node_id"] == root["id"]
    assert "An overview of the test workspace." in guide["content"]
    assert "Branch One" in guide["content"]
    assert len(guide["citations"]) == 1

    assert len(fake_sarvam.calls_of("get_parsed_markdown")) == 1
    builder_session_call = fake_sarvam.calls_of("create_builder_session")[0]
    assert builder_session_call["agent_id"] == "agent-1"
    assert builder_session_call["metadata"] == {
        "workspace_id": workspace_id,
        "role": "builder",
    }
    builder_turn_call = fake_sarvam.calls_of("run_structured_turn")[0]
    assert "Document outline for notes.txt" in builder_turn_call["input"]
    assert "Mode: document" in builder_turn_call["input"]
    assert "Target language: English (en-IN)" in builder_turn_call["input"]
    assert fake_sarvam.calls_of("delete_session") == [{"session_id": "session-2"}]

    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    assert len(fake_sarvam.calls_of("upload_document")) == 1
    assert fake_sarvam.calls_of("upload_document")[0]["kb_id"] == "kb-1"

    agent_calls = fake_sarvam.calls_of("apply_agent")
    assert len(agent_calls) == 2
    builder_call = next(c for c in agent_calls if c["name"].startswith("anveshan-builder-"))
    tutor_call = next(c for c in agent_calls if c["name"].startswith("anveshan-tutor-"))
    builder_spec = builder_call["spec"]
    tutor_spec = tutor_call["spec"]

    assert builder_call["publish_bindings"] is True
    assert tutor_call["publish_bindings"] is True
    assert builder_spec.model == "deepseekv4.1-flash-1017"
    assert builder_spec.output_type is MapPatch
    assert builder_spec.knowledge_bases == ("kb-1",)
    assert builder_spec.builtin_tools == ()
    assert builder_spec.model_settings.temperature == 0.2
    assert builder_spec.model_settings.max_output_tokens == 4000
    assert builder_spec.limits.max_turns == 8
    assert builder_spec.limits.max_tool_calls_per_turn == 8
    assert builder_spec.limits.max_tokens_per_turn == 40000

    assert tutor_spec.model == "sarvam-105b"
    assert tutor_spec.output_type is None
    assert tutor_spec.knowledge_bases == ("kb-1",)
    assert tutor_spec.builtin_tools == ()
    assert tutor_spec.model_settings.temperature == 0.4
    assert tutor_spec.model_settings.max_output_tokens == 2000
    assert tutor_spec.limits.max_turns == 6
    assert tutor_spec.limits.max_tool_calls_per_turn == 6
    assert tutor_spec.limits.max_tokens_per_turn == 30000

    session_call = fake_sarvam.calls_of("create_tutor_session")[0]
    assert session_call["agent_id"] == "agent-2"
    assert session_call["title"] == "Test workspace"
    assert session_call["end_user_id"] == workspace["user_id"]
    assert session_call["metadata"] == {
        "workspace_id": workspace_id,
        "role": "tutor",
    }

    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    assert job.status == "done"
    assert job.result["kb_id"] == "kb-1"
    assert job.result["tutor_session_id"] == "session-1"
    db.close()


def test_web_workspace_provisions_agents_without_kb(
    client, session_factory, storage, fake_sarvam
):
    response = client.post(
        "/api/workspaces",
        data={
            "mode": "web",
            "language_code": "en-IN",
            "prompt": "Teach me photosynthesis",
        },
    )
    assert response.status_code == 202
    created = response.json()

    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    workspace = snapshot["workspace"]
    assert workspace["status"] == "ready"
    assert workspace["kb_id"] is None
    assert workspace["builder_agent_id"] is not None
    assert workspace["tutor_agent_id"] is not None
    assert snapshot["session"]["session_id"] == "session-1"
    assert len(snapshot["nodes"]) == 5
    assert all(node["origin"] == "web" for node in snapshot["nodes"] if node["depth"] == 1)
    assert len(snapshot["sources"]) == 5
    assert all(source["kind"] == "web" for source in snapshot["sources"])
    assert all(
        source["url"] == "https://example.com/photosynthesis"
        for source in snapshot["sources"]
    )
    assert fake_sarvam.calls_of("get_parsed_markdown") == []

    assert fake_sarvam.calls_of("create_knowledge_base") == []
    assert fake_sarvam.calls_of("upload_document") == []
    agent_calls = fake_sarvam.calls_of("apply_agent")
    assert len(agent_calls) == 2
    for call in agent_calls:
        spec = call["spec"]
        assert call["publish_bindings"] is False
        assert spec.knowledge_bases is None
        assert [tool.name for tool in spec.builtin_tools] == ["web_search"]
    builder_turn_call = fake_sarvam.calls_of("run_structured_turn")[0]
    assert "Mode: web" in builder_turn_call["input"]
    assert "Use web search" in builder_turn_call["input"]


def test_hybrid_workspace_provisions_kb_and_web_search(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client, mode="hybrid")
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    workspace = snapshot["workspace"]
    assert workspace["status"] == "ready"
    assert workspace["kb_id"] == "kb-1"
    assert snapshot["documents"][0]["status"] == "ready"
    assert len(snapshot["nodes"]) == 5
    assert {source["kind"] for source in snapshot["sources"]} == {"document", "web"}
    assert {node["origin"] for node in snapshot["nodes"] if node["depth"] == 1} == {
        "hybrid"
    }

    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    assert len(fake_sarvam.calls_of("upload_document")) == 1
    agent_calls = fake_sarvam.calls_of("apply_agent")
    assert len(agent_calls) == 2
    for call in agent_calls:
        spec = call["spec"]
        assert call["publish_bindings"] is True
        assert spec.knowledge_bases == ("kb-1",)
        assert [tool.name for tool in spec.builtin_tools] == ["web_search"]
    builder_turn_call = fake_sarvam.calls_of("run_structured_turn")[0]
    assert "Mode: hybrid" in builder_turn_call["input"]
    assert "Document outline for notes.txt" in builder_turn_call["input"]


def test_provisioning_is_idempotent_on_retry(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    workspace_id = created["workspace_id"]
    job_id = created["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    # Simulate the job being retried after it already succeeded.
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.status = "queued"
    job.attempts = 0
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()

    _run_job(job_id, session_factory, fake_sarvam, storage)

    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    assert len(fake_sarvam.calls_of("upload_document")) == 1
    assert len(fake_sarvam.calls_of("apply_agent")) == 2
    assert len(fake_sarvam.calls_of("create_tutor_session")) == 1
    assert len(fake_sarvam.calls_of("create_builder_session")) == 1
    assert len(fake_sarvam.calls_of("run_structured_turn")) == 1
    assert len(fake_sarvam.calls_of("get_parsed_markdown")) == 1

    db = session_factory()
    sessions = db.scalars(
        select(SarvamSession).where(
            SarvamSession.workspace_id == uuid.UUID(workspace_id)
        )
    ).all()
    assert len(sessions) == 1
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    assert workspace.status == "ready"
    assert workspace.graph_version == 1
    assert len(workspace.nodes) == 5
    assert len(workspace.map_events) == 1
    assert len(workspace.messages) == 1
    db.close()


def test_provisioning_failure_marks_document_and_retries(
    client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    workspace_id = created["workspace_id"]
    job_id = created["job_id"]
    fake_sarvam.fail_upload = RuntimeError("Sarvam upload failed")

    _run_job(job_id, session_factory, fake_sarvam, storage)

    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    assert job.status == "queued"
    assert job.attempts == 1
    assert workspace.status == "provisioning"
    assert workspace.kb_id == "kb-1"
    assert workspace.documents[0].status == "failed"
    assert "Sarvam upload failed" in workspace.documents[0].error_message
    storage_key = workspace.documents[0].storage_key
    assert (storage.base_dir / storage_key).exists()
    db.close()

    fake_sarvam.fail_upload = None
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["documents"][0]["status"] == "ready"
    assert not (storage.base_dir / storage_key).exists()


def test_missing_document_is_unrecoverable(client, session_factory, storage, fake_sarvam):
    created = _create_document_workspace(client)
    workspace_id = created["workspace_id"]
    job_id = created["job_id"]

    # Remove the document row to simulate a corrupt workspace.
    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    for document in list(workspace.documents):
        db.delete(document)
    db.commit()
    db.close()

    _run_job(job_id, session_factory, fake_sarvam, storage)

    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    assert job.status == "failed"
    assert workspace.status == "error"
    assert "no document" in workspace.error_message.lower()
    db.close()
