from __future__ import annotations

import uuid

from app.models import Job, Workspace


def _create_document_workspace(client, *, language_code="en-IN", mode="document", prompt=None):
    data = {"mode": mode, "language_code": language_code}
    if prompt is not None:
        data["prompt"] = prompt
    return client.post(
        "/api/workspaces",
        data=data,
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )


def test_document_mode_requires_file(client):
    response = client.post(
        "/api/workspaces",
        data={"mode": "document", "language_code": "en-IN"},
    )
    assert response.status_code == 400
    assert "document file is required" in response.json()["detail"].lower()


def test_web_mode_requires_prompt_and_rejects_file(client):
    response = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN"},
    )
    assert response.status_code == 400
    assert "prompt is required" in response.json()["detail"].lower()

    response = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN", "prompt": "Photosynthesis"},
        files={"file": ("notes.txt", b"not allowed", "text/plain")},
    )
    assert response.status_code == 400
    assert "do not accept a document" in response.json()["detail"].lower()


def test_hybrid_mode_requires_file(client):
    response = client.post(
        "/api/workspaces",
        data={"mode": "hybrid", "language_code": "en-IN", "prompt": "Add context"},
    )
    assert response.status_code == 400
    assert "document file is required" in response.json()["detail"].lower()


def test_invalid_language_rejected(client):
    response = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "xx-XX", "prompt": "Photosynthesis"},
    )
    assert response.status_code == 400
    assert "unsupported language" in response.json()["detail"].lower()


def test_create_document_workspace_and_snapshot(client, db_session, storage):
    response = _create_document_workspace(client)
    assert response.status_code == 202
    body = response.json()
    assert "workspace_id" in body and "job_id" in body

    snapshot = client.get(f"/api/workspaces/{body['workspace_id']}")
    assert snapshot.status_code == 200
    data = snapshot.json()
    assert data["workspace"]["mode"] == "document"
    assert data["workspace"]["status"] == "queued"
    assert data["workspace"]["language_code"] == "en-IN"
    assert data["workspace"]["tts_speaker"] == "aparna_en_edtech"
    assert len(data["documents"]) == 1
    document = data["documents"][0]
    assert document["filename"] == "notes.txt"
    assert document["status"] == "uploaded"
    assert document["size_bytes"] == len(b"Anveshan test notes")
    assert data["active_job"]["type"] == "bootstrap_workspace"
    assert data["active_job"]["status"] == "queued"
    assert storage.read(document["storage_key"]) == b"Anveshan test notes"

    job = db_session.get(Job, uuid.UUID(body["job_id"]))
    assert job is not None
    assert str(job.workspace_id) == body["workspace_id"]


def test_create_web_workspace(client):
    response = client.post(
        "/api/workspaces",
        data={
            "mode": "web",
            "language_code": "hi-IN",
            "prompt": "Teach me photosynthesis",
            "title": "Photosynthesis",
        },
    )
    assert response.status_code == 202
    workspace_id = response.json()["workspace_id"]
    data = client.get(f"/api/workspaces/{workspace_id}").json()
    assert data["workspace"]["mode"] == "web"
    assert data["workspace"]["title"] == "Photosynthesis"
    assert data["workspace"]["description"] == "Teach me photosynthesis"
    assert data["workspace"]["language_code"] == "hi-IN"
    assert data["workspace"]["tts_speaker"] == "ishita_hi_edtech"
    assert data["documents"] == []


def test_create_hybrid_workspace(client):
    response = _create_document_workspace(client, mode="hybrid")
    assert response.status_code == 202
    workspace_id = response.json()["workspace_id"]
    data = client.get(f"/api/workspaces/{workspace_id}").json()
    assert data["workspace"]["mode"] == "hybrid"
    assert data["workspace"]["title"] == "notes"
    assert len(data["documents"]) == 1


def test_list_and_patch_workspace(client):
    created = _create_document_workspace(client).json()
    workspace_id = created["workspace_id"]

    listing = client.get("/api/workspaces")
    assert listing.status_code == 200
    assert [w["id"] for w in listing.json()] == [workspace_id]

    patched = client.patch(
        f"/api/workspaces/{workspace_id}",
        json={"title": "Renamed", "language_code": "ta-IN"},
    )
    assert patched.status_code == 200
    body = patched.json()
    assert body["title"] == "Renamed"
    assert body["language_code"] == "ta-IN"
    assert body["tts_speaker"] == "gokul_ta_narration"

    patched = client.patch(
        f"/api/workspaces/{workspace_id}",
        json={"tts_speaker": "custom_speaker"},
    )
    assert patched.status_code == 200
    assert patched.json()["tts_speaker"] == "custom_speaker"

    bad = client.patch(
        f"/api/workspaces/{workspace_id}",
        json={"language_code": "xx-XX"},
    )
    assert bad.status_code == 400


def test_delete_workspace_cleans_up_sarvam_and_db(client, db_session, fake_sarvam, storage):
    created = _create_document_workspace(client).json()
    workspace_id = created["workspace_id"]
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    storage_key = snapshot["documents"][0]["storage_key"]
    assert storage.read(storage_key) == b"Anveshan test notes"
    workspace = db_session.get(Workspace, uuid.UUID(workspace_id))
    workspace.kb_id = "kb-delete"
    workspace.builder_agent_id = "agent-builder-delete"
    workspace.tutor_agent_id = "agent-tutor-delete"
    job = db_session.get(Job, uuid.UUID(created["job_id"]))
    job.status = "done"
    db_session.commit()

    from app.models import SarvamSession

    db_session.add(
        SarvamSession(
            workspace_id=workspace.id,
            role="tutor",
            session_id="session-delete",
            status="active",
        )
    )
    db_session.commit()

    response = client.delete(f"/api/workspaces/{workspace_id}")
    assert response.status_code == 204
    assert client.get(f"/api/workspaces/{workspace_id}").status_code == 404
    assert fake_sarvam.calls_of("delete_session") == [{"session_id": "session-delete"}]
    assert {c["agent_id"] for c in fake_sarvam.calls_of("delete_agent")} == {
        "agent-builder-delete",
        "agent-tutor-delete",
    }
    assert fake_sarvam.calls_of("delete_knowledge_base") == [{"kb_id": "kb-delete"}]
    assert not (storage.base_dir / storage_key).exists()


def test_delete_workspace_rejects_active_job(client, fake_sarvam):
    created = _create_document_workspace(client).json()
    workspace_id = created["workspace_id"]

    response = client.delete(f"/api/workspaces/{workspace_id}")

    assert response.status_code == 409
    assert "active job" in response.json()["detail"].lower()
    assert client.get(f"/api/workspaces/{workspace_id}").status_code == 200
    assert fake_sarvam.calls_of("delete_session") == []


def test_phase_4_endpoints_validate_requests(client):
    created = _create_document_workspace(client).json()
    workspace_id = created["workspace_id"]
    # Workspace is still queued, so both endpoints reject it before body checks.
    documents = client.post(f"/api/workspaces/{workspace_id}/documents")
    assert documents.status_code == 422
    ask = client.post(f"/api/workspaces/{workspace_id}/ask", json={"message": "Hi"})
    assert ask.status_code == 400
