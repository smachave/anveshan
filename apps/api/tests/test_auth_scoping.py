from __future__ import annotations

import uuid

from fastapi.testclient import TestClient


def _create_workspace(client: TestClient) -> str:
    response = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN", "prompt": "Photosynthesis"},
    )
    assert response.status_code == 202
    return response.json()["workspace_id"]


def test_workspaces_are_isolated_by_cookie(client, other_client):
    workspace_id = _create_workspace(client)

    # Owner can read, update, and list the workspace.
    assert client.get(f"/api/workspaces/{workspace_id}").status_code == 200
    assert client.get("/api/workspaces").json()[0]["id"] == workspace_id

    # A different anonymous cookie cannot see or touch it.
    assert other_client.get("/api/workspaces").json() == []
    assert other_client.get(f"/api/workspaces/{workspace_id}").status_code == 404
    assert (
        other_client.patch(
            f"/api/workspaces/{workspace_id}", json={"title": "Hijacked"}
        ).status_code
        == 404
    )
    assert other_client.delete(f"/api/workspaces/{workspace_id}").status_code == 404
    assert (
        other_client.post(
            f"/api/workspaces/{workspace_id}/expand",
            json={"node_id": str(uuid.uuid4())},
        ).status_code
        == 404
    )

    # Owner's workspace is untouched.
    data = client.get(f"/api/workspaces/{workspace_id}").json()
    assert data["workspace"]["title"] != "Hijacked"
