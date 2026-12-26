from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select

from app.models import Document, Job, SarvamSession, Workspace, WorkspaceEvent, utcnow
from app.services.documents import add_document
from app.services.expansion import expand_node
from app.services.jobs import claim_next_job, execute_job
from app.services.provisioning import bootstrap_workspace

HANDLERS = {
    "bootstrap_workspace": bootstrap_workspace,
    "expand_node": expand_node,
    "add_document": add_document,
}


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


def _setup_ready_workspace(
    client, session_factory, storage, fake_sarvam, *, mode="document"
):
    if mode == "web":
        response = client.post(
            "/api/workspaces",
            data={
                "mode": "web",
                "language_code": "en-IN",
                "prompt": "Teach me photosynthesis",
                "title": "Test workspace",
            },
        )
    else:
        response = client.post(
            "/api/workspaces",
            data={"mode": mode, "language_code": "en-IN", "title": "Test workspace"},
            files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
        )
    assert response.status_code == 202
    created = response.json()
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    return created["workspace_id"], snapshot


def test_add_document_endpoint_validates_and_enqueues(
    client, other_client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    assert len(snapshot_before["documents"]) == 1

    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("extra.txt", b"Extra notes", "text/plain")},
    )
    assert response.status_code == 202
    body = response.json()
    assert body["session_will_restart"] is False
    job_id = body["job_id"]

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert len(snapshot["documents"]) == 2
    new_document = next(
        document for document in snapshot["documents"] if document["filename"] == "extra.txt"
    )
    assert new_document["status"] == "uploaded"
    assert snapshot["active_job"]["id"] == job_id
    assert snapshot["active_job"]["type"] == "add_document"
    assert snapshot["active_job"]["payload"] == {"document_id": new_document["id"]}

    conflict = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("another.txt", b"Another", "text/plain")},
    )
    assert conflict.status_code == 409
    assert job_id in conflict.json()["detail"]

    # Complete the job so validation errors can be tested without a 409.
    _run_job(job_id, session_factory, fake_sarvam, storage)

    invalid_type = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("malware.exe", b"MZ", "application/octet-stream")},
    )
    assert invalid_type.status_code == 400
    assert "unsupported file type" in invalid_type.json()["detail"].lower()

    empty = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("empty.txt", b"", "text/plain")},
    )
    assert empty.status_code == 400
    assert "empty" in empty.json()["detail"].lower()

    other = other_client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("other.txt", b"Other", "text/plain")},
    )
    assert other.status_code == 404

    queued = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN", "prompt": "Photosynthesis"},
    ).json()
    not_ready = client.post(
        f"/api/workspaces/{queued['workspace_id']}/documents",
        files={"file": ("notes.txt", b"Notes", "text/plain")},
    )
    assert not_ready.status_code == 400


def test_add_document_to_existing_kb_uploads_same_kb_without_restart(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    assert snapshot_before["workspace"]["kb_id"] == "kb-1"
    assert snapshot_before["session"]["session_id"] == "session-1"
    assert snapshot_before["workspace"]["session_epoch"] == 1

    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("extra.txt", b"Extra notes", "text/plain")},
    )
    assert response.status_code == 202
    assert response.json()["session_will_restart"] is False
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    workspace = snapshot["workspace"]
    assert workspace["status"] == "ready"
    assert workspace["mode"] == "document"
    assert workspace["kb_id"] == "kb-1"
    assert workspace["session_epoch"] == 1
    assert snapshot["session"]["session_id"] == "session-1"
    assert snapshot["active_job"] is None
    assert snapshot["last_job"]["id"] == job_id
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["last_job"]["result"]["session_restarted"] is False

    new_document = next(
        document for document in snapshot["documents"] if document["filename"] == "extra.txt"
    )
    assert new_document["status"] == "ready"
    assert new_document["sarvam_file_id"] == "file-2"
    assert new_document["parsed_outline"]["text"].startswith("# Notes")
    assert not (storage.base_dir / new_document["storage_key"]).exists()

    assert any(
        notice["type"] == "source_added" and "extra.txt" in notice["message"]
        for notice in snapshot["notices"]
    )
    assert not any(notice["type"] == "session_restarted" for notice in snapshot["notices"])

    upload_calls = fake_sarvam.calls_of("upload_document")
    assert len(upload_calls) == 2
    assert all(call["kb_id"] == "kb-1" for call in upload_calls)
    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    assert len(fake_sarvam.calls_of("create_tutor_session")) == 1
    assert len(fake_sarvam.calls_of("apply_agent")) == 2
    assert len(fake_sarvam.calls_of("get_parsed_markdown")) == 2

    # The new document is available for later expansions.
    branch = next(node for node in snapshot["nodes"] if node["depth"] == 1)
    fake_sarvam.builder_output = {
        "action": "expand",
        "target_node_id": branch["id"],
        "root": None,
        "target_explanation": "Expanded with the new source.",
        "key_points": [],
        "children": [],
        "suggested_questions": [],
    }
    expand = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": branch["id"]},
    )
    assert expand.status_code == 202
    _run_job(expand.json()["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["last_job"]["status"] == "done"
    assert any(
        document["filename"] == "extra.txt" and document["status"] == "ready"
        for document in snapshot["documents"]
    )


def test_add_first_document_to_web_workspace_attaches_kb_updates_mode_and_restarts_session(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam, mode="web"
    )
    assert snapshot_before["workspace"]["mode"] == "web"
    assert snapshot_before["workspace"]["kb_id"] is None
    assert snapshot_before["session"]["session_id"] == "session-1"
    assert snapshot_before["workspace"]["session_epoch"] == 1

    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    assert response.json()["session_will_restart"] is True
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    workspace = snapshot["workspace"]
    assert workspace["status"] == "ready"
    assert workspace["mode"] == "hybrid"
    assert workspace["kb_id"] == "kb-1"
    assert workspace["session_epoch"] == 2
    assert snapshot["session"]["session_id"] == "session-3"
    assert snapshot["session"]["status"] == "active"
    assert snapshot["session"]["seed_summary"] is not None
    assert "Test workspace" in snapshot["session"]["seed_summary"]
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["last_job"]["result"]["session_restarted"] is True

    assert len(snapshot["documents"]) == 1
    document = snapshot["documents"][0]
    assert document["status"] == "ready"
    assert document["sarvam_file_id"] == "file-1"
    assert not (storage.base_dir / document["storage_key"]).exists()

    notice_types = [notice["type"] for notice in snapshot["notices"]]
    assert "session_restarted" in notice_types
    assert "source_added" in notice_types
    restart_notice = next(
        notice for notice in snapshot["notices"] if notice["type"] == "session_restarted"
    )
    assert "restarted" in restart_notice["message"]

    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    upload_calls = fake_sarvam.calls_of("upload_document")
    assert len(upload_calls) == 1
    assert upload_calls[0]["kb_id"] == "kb-1"

    agent_calls = fake_sarvam.calls_of("apply_agent")
    assert len(agent_calls) == 4
    for call in agent_calls[-2:]:
        assert call["publish_bindings"] is True
        assert call["spec"].knowledge_bases == ("kb-1",)
        assert [tool.name for tool in call["spec"].builtin_tools] == ["web_search"]

    assert len(fake_sarvam.calls_of("create_tutor_session")) == 2

    db = session_factory()
    sessions = list(
        db.scalars(
            select(SarvamSession)
            .where(SarvamSession.workspace_id == uuid.UUID(workspace_id))
            .order_by(SarvamSession.created_at)
        ).all()
    )
    assert [session.status for session in sessions] == ["retired", "active"]
    assert sessions[0].retired_reason == "source_added"
    assert sessions[0].retired_at is not None
    db.close()


def test_add_document_job_is_idempotent_on_retry(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("extra.txt", b"Extra notes", "text/plain")},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)
    assert len(fake_sarvam.calls_of("upload_document")) == 2

    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.status = "queued"
    job.attempts = 0
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()

    _run_job(job_id, session_factory, fake_sarvam, storage)

    assert len(fake_sarvam.calls_of("upload_document")) == 2
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert len(snapshot["documents"]) == 2
    source_events = [
        notice
        for notice in snapshot["notices"]
        if notice["type"] == "source_added" and "extra.txt" in notice["message"]
    ]
    assert len(source_events) == 1


def test_add_document_failure_keeps_workspace_ready_and_marks_document_failed(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("extra.txt", b"Extra notes", "text/plain")},
    )
    job_id = response.json()["job_id"]
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.max_attempts = 1
    db.commit()
    db.close()

    fake_sarvam.fail_upload = RuntimeError("upload failed")
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["error_message"] is None
    assert snapshot["last_job"]["status"] == "failed"
    assert "upload failed" in snapshot["last_job"]["error_message"]
    new_document = next(
        document for document in snapshot["documents"] if document["filename"] == "extra.txt"
    )
    assert new_document["status"] == "failed"
    assert "upload failed" in new_document["error_message"]
    assert (storage.base_dir / new_document["storage_key"]).exists()
    assert any(
        "Could not add document" in notice["message"]
        for notice in snapshot["notices"]
    )


def test_add_document_retry_reuses_kb_and_document(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/documents",
        files={"file": ("extra.txt", b"Extra notes", "text/plain")},
    )
    job_id = response.json()["job_id"]
    fake_sarvam.fail_upload = RuntimeError("temporary failure")
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["active_job"]["status"] == "queued"
    assert snapshot["active_job"]["attempts"] == 1
    failed_document = next(
        document for document in snapshot["documents"] if document["filename"] == "extra.txt"
    )
    assert (storage.base_dir / failed_document["storage_key"]).exists()

    fake_sarvam.fail_upload = None
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["workspace"]["kb_id"] == "kb-1"
    new_document = next(
        document for document in snapshot["documents"] if document["filename"] == "extra.txt"
    )
    assert new_document["status"] == "ready"
    assert new_document["sarvam_file_id"] == "file-2"
    assert not (storage.base_dir / new_document["storage_key"]).exists()
    assert len(fake_sarvam.calls_of("create_knowledge_base")) == 1
    assert len(fake_sarvam.calls_of("upload_document")) == 3
    source_events = [
        notice
        for notice in snapshot["notices"]
        if notice["type"] == "source_added" and "extra.txt" in notice["message"]
    ]
    assert len(source_events) == 1
