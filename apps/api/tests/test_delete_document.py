from __future__ import annotations

import hashlib
import uuid

from sqlalchemy import select

from app.models import Document, Job, Node, Source
from app.services.documents import add_document, delete_document
from app.services.expansion import expand_node
from app.services.jobs import claim_next_job, execute_job
from app.services.provisioning import bootstrap_workspace

HANDLERS = {
    "bootstrap_workspace": bootstrap_workspace,
    "expand_node": expand_node,
    "add_document": add_document,
    "delete_document": delete_document,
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


def test_delete_document_endpoint_enqueues_and_removes_kb_file(
    client, other_client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document = snapshot_before["documents"][0]
    assert document["sarvam_file_id"] == "file-1"
    session_before = snapshot_before["session"]["session_id"]

    db = session_factory()
    try:
        root = db.scalars(
            select(Node).where(Node.workspace_id == uuid.UUID(workspace_id))
        ).first()
        assert root is not None
        source = Source(
            workspace_id=uuid.UUID(workspace_id),
            node_id=root.id,
            kind="document",
            title="notes.txt",
            document_id=uuid.UUID(document["id"]),
            quote="Anveshan test notes",
            verified=True,
        )
        db.add(source)
        db.commit()
        source_id = source.id
    finally:
        db.close()

    other = other_client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document['id']}"
    )
    assert other.status_code == 404

    malformed = client.delete(
        f"/api/workspaces/{workspace_id}/documents/not-a-uuid"
    )
    assert malformed.status_code == 404

    missing = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{uuid.uuid4()}"
    )
    assert missing.status_code == 404

    response = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document['id']}"
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert len(snapshot["documents"]) == 1
    assert snapshot["active_job"]["id"] == job_id
    assert snapshot["active_job"]["type"] == "delete_document"
    assert snapshot["active_job"]["payload"] == {"document_id": document["id"]}

    conflict = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document['id']}"
    )
    assert conflict.status_code == 409
    assert job_id in conflict.json()["detail"]

    _run_job(job_id, session_factory, fake_sarvam, storage)

    after = client.get(f"/api/workspaces/{workspace_id}").json()
    assert after["documents"] == []
    assert after["workspace"]["status"] == "ready"
    assert after["workspace"]["mode"] == "document"
    assert after["session"]["session_id"] == session_before
    assert after["active_job"] is None
    assert after["last_job"]["status"] == "done"
    assert any(
        notice["type"] == "source_deleted" and "notes.txt" in notice["message"]
        for notice in after["notices"]
    )
    assert ("delete_document", {"kb_id": "kb-1", "file_id": "file-1"}) in fake_sarvam.calls

    linked_source = next(source for source in after["sources"] if source["id"] == str(source_id))
    assert linked_source["document_id"] is None
    assert linked_source["quote"] == "Anveshan test notes"


def test_delete_document_cleans_up_staged_file_without_kb_file(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _ = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam, mode="web"
    )
    document_id = uuid.uuid4()
    storage_key = f"workspaces/{workspace_id}/documents/{document_id}/staged.txt"
    storage.save(storage_key, b"Staged notes")

    db = session_factory()
    try:
        db.add(
            Document(
                id=document_id,
                workspace_id=uuid.UUID(workspace_id),
                filename="staged.txt",
                mime_type="text/plain",
                size_bytes=12,
                sha256=hashlib.sha256(b"Staged notes").hexdigest(),
                storage_key=storage_key,
                status="failed",
                error_message="Upload failed",
            )
        )
        db.commit()
    finally:
        db.close()

    response = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document_id}"
    )
    assert response.status_code == 202
    _run_job(response.json()["job_id"], session_factory, fake_sarvam, storage)

    assert not (storage.base_dir / storage_key).exists()
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["documents"] == []
    assert snapshot["workspace"]["mode"] == "web"
    assert not any(
        call == "delete_document" for call, _ in fake_sarvam.calls
    )


def test_delete_document_requires_ready_workspace(
    client, session_factory
):
    created = client.post(
        "/api/workspaces",
        data={
            "mode": "web",
            "language_code": "en-IN",
            "prompt": "Teach me photosynthesis",
        },
    ).json()
    workspace_id = created["workspace_id"]
    document_id = uuid.uuid4()
    db = session_factory()
    try:
        db.add(
            Document(
                id=document_id,
                workspace_id=uuid.UUID(workspace_id),
                filename="notes.txt",
                mime_type="text/plain",
                size_bytes=5,
                sha256=hashlib.sha256(b"notes").hexdigest(),
                storage_key=f"workspaces/{workspace_id}/documents/{document_id}/notes.txt",
                status="uploaded",
            )
        )
        db.commit()
    finally:
        db.close()

    response = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document_id}"
    )
    assert response.status_code == 400
    assert "ready" in response.json()["detail"].lower()


def test_delete_document_failure_is_non_fatal_and_keeps_document(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    document_id = snapshot["documents"][0]["id"]
    fake_sarvam.fail_delete_document = RuntimeError("KB unavailable")

    response = client.delete(
        f"/api/workspaces/{workspace_id}/documents/{document_id}"
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]

    db = session_factory()
    try:
        job = db.get(Job, uuid.UUID(job_id))
        assert job is not None
        job.max_attempts = 1
        db.commit()
    finally:
        db.close()

    _run_job(job_id, session_factory, fake_sarvam, storage)

    after = client.get(f"/api/workspaces/{workspace_id}").json()
    assert [document["id"] for document in after["documents"]] == [document_id]
    assert after["workspace"]["status"] == "ready"
    assert after["active_job"] is None
    assert after["last_job"]["status"] == "failed"
    assert after["last_job"]["type"] == "delete_document"
    assert any(
        notice["message"] == "Could not remove document: KB unavailable"
        for notice in after["notices"]
    )
