from __future__ import annotations

import json
import uuid
from datetime import timedelta

from sqlalchemy import select

from app.models import (
    Job,
    Message,
    Node,
    SarvamSession,
    User,
    Workspace,
    WorkspaceEvent,
    utcnow,
)
from app.services.documents import add_document
from app.services.expansion import expand_node
from app.services.jobs import claim_next_job, execute_job
from app.services.provisioning import bootstrap_workspace
from app.services.tutor import (
    SESSION_RESTARTED_MESSAGE,
    create_tutor_session,
    get_active_tutor_session,
    restart_tutor_session,
    retire_tutor_session,
)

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


def _parse_sse(text: str) -> list[tuple[str, dict | None]]:
    events: list[tuple[str, dict | None]] = []
    for block in text.replace("\r\n", "\n").split("\n\n"):
        if not block.strip():
            continue
        event = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        payload = json.loads("\n".join(data_lines)) if data_lines else None
        events.append((event, payload))
    return events


def _make_user_workspace(
    db,
    *,
    mode="document",
    status="ready",
    tutor_agent_id="agent-tutor",
    tutor_version=1,
):
    user = User()
    db.add(user)
    db.flush()
    workspace = Workspace(
        user_id=user.id,
        title="Test workspace",
        mode=mode,
        status=status,
        language_code="en-IN",
        tutor_agent_id=tutor_agent_id,
        tutor_version=tutor_version,
        session_epoch=1,
    )
    db.add(workspace)
    db.commit()
    db.refresh(user)
    db.refresh(workspace)
    return user, workspace


def test_create_tutor_session_stores_active_session(db_session, fake_sarvam):
    user, workspace = _make_user_workspace(db_session)

    session = create_tutor_session(db_session, workspace, user, fake_sarvam)

    assert session.status == "active"
    assert session.role == "tutor"
    assert session.session_id == "session-1"
    assert session.agent_version == 1
    assert get_active_tutor_session(db_session, workspace).id == session.id

    call = fake_sarvam.calls_of("create_tutor_session")[0]
    assert call["agent_id"] == "agent-tutor"
    assert call["title"] == "Test workspace"
    assert call["end_user_id"] == str(user.id)
    assert call["metadata"] == {
        "workspace_id": str(workspace.id),
        "role": "tutor",
    }
    assert call["idempotency_key"] == f"anveshan-tutor-{workspace.id}-epoch-1"


def test_retire_tutor_session_marks_retired_and_increments_epoch(
    db_session, fake_sarvam
):
    user, workspace = _make_user_workspace(db_session)
    session = create_tutor_session(db_session, workspace, user, fake_sarvam)

    retired = retire_tutor_session(db_session, workspace, "source_added")

    assert retired is not None
    assert retired.id == session.id
    assert retired.status == "retired"
    assert retired.retired_reason == "source_added"
    assert retired.retired_at is not None
    assert workspace.session_epoch == 2
    assert get_active_tutor_session(db_session, workspace) is None


def test_restart_tutor_session_creates_new_session_and_event(
    db_session, fake_sarvam
):
    user, workspace = _make_user_workspace(db_session)
    old_session = create_tutor_session(db_session, workspace, user, fake_sarvam)
    root = Node(
        workspace_id=workspace.id,
        title="Root",
        title_normalized="root",
        hook="Root hook",
        depth=0,
        sort_order=0,
        origin="root",
    )
    db_session.add(root)
    db_session.flush()
    db_session.add(
        Message(
            workspace_id=workspace.id,
            role="user",
            content="What is the main idea?",
        )
    )
    db_session.add(
        Message(
            workspace_id=workspace.id,
            role="assistant",
            content="The main idea is X.",
        )
    )
    db_session.commit()

    new_session = restart_tutor_session(
        db_session, workspace, user, fake_sarvam, reason="source_added"
    )

    assert new_session.id != old_session.id
    assert new_session.session_id == "session-2"
    assert new_session.status == "active"
    assert new_session.seed_summary is not None
    assert "Context from the previous tutor session" in new_session.seed_summary
    assert "Test workspace" in new_session.seed_summary
    assert "Root" in new_session.seed_summary
    assert "What is the main idea?" in new_session.seed_summary
    assert workspace.session_epoch == 2

    db_session.refresh(old_session)
    assert old_session.status == "retired"
    events = list(
        db_session.scalars(
            select(WorkspaceEvent).where(
                WorkspaceEvent.workspace_id == workspace.id
            )
        ).all()
    )
    restart_events = [event for event in events if event.type == "session_restarted"]
    assert len(restart_events) == 1
    assert restart_events[0].message == SESSION_RESTARTED_MESSAGE


def test_ask_streams_deltas_persists_messages_and_citations(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    assert len(snapshot_before["messages"]) == 1

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Explain the main argument"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")

    events = _parse_sse(response.text)
    deltas = [payload["text"] for event, payload in events if event == "delta"]
    assert "".join(deltas) == "Hello world[cite:kb-1]"
    done = [payload for event, payload in events if event == "done"]
    assert len(done) == 1
    assert done[0]["message_id"]
    assert len(done[0]["citations"]) == 1
    citation = done[0]["citations"][0]
    assert citation["cite_id"] == "kb-1"
    assert citation["kind"] == "document"
    assert citation["title"] == "notes.txt"
    assert citation["location"] == "Page 1"

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    messages = snapshot["messages"]
    assert [message["role"] for message in messages] == [
        "assistant",
        "user",
        "assistant",
    ]
    assert messages[1]["content"] == "Explain the main argument"
    assert messages[1]["node_id"] is None
    assert messages[2]["content"] == "Hello world[cite:kb-1]"
    assert messages[2]["node_id"] is None
    assert messages[2]["citations"][0]["cite_id"] == "kb-1"
    assert messages[2]["id"] == done[0]["message_id"]

    stream_call = fake_sarvam.calls_of("stream_turn")[-1]
    assert stream_call["session_id"] == "session-1"
    prompt = stream_call["input"]
    assert "Workspace title: Test workspace" in prompt
    assert "Mode: document" in prompt
    assert "Target language: English (en-IN)" in prompt
    assert "Documents in this workspace:" in prompt
    assert "- notes.txt" in prompt
    assert "Current map outline:" in prompt
    assert "- Test workspace" in prompt
    assert "Branch One" in prompt
    assert "First branch hook" in prompt
    assert "Cite only claims that depend on a source" in prompt
    assert "Do not add a separate Sources list" in prompt
    assert "User question: Explain the main argument" in prompt
    assert "Do not change or propose changes to the mind map" in prompt


def test_ask_includes_node_context(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    branch = next(node for node in snapshot["nodes"] if node["depth"] == 1)

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Why does this matter?", "node_id": branch["id"]},
    )
    assert response.status_code == 200

    prompt = fake_sarvam.calls_of("stream_turn")[-1]["input"]
    assert "Selected node context:" in prompt
    assert f"- Title: {branch['title']}" in prompt
    assert f"- Hook: {branch['hook']}" in prompt
    assert "Path: Test workspace → Branch One" in prompt

    snapshot_after = client.get(f"/api/workspaces/{workspace_id}").json()
    user_message = snapshot_after["messages"][-2]
    assistant_message = snapshot_after["messages"][-1]
    assert user_message["role"] == "user"
    assert user_message["node_id"] == branch["id"]
    assert assistant_message["role"] == "assistant"
    assert assistant_message["node_id"] == branch["id"]


def test_ask_returns_409_while_job_active_and_validates(
    client, other_client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    branch = next(node for node in snapshot["nodes"] if node["depth"] == 1)

    # Unknown node in this workspace.
    missing = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Hello", "node_id": str(uuid.uuid4())},
    )
    assert missing.status_code == 404

    # Whitespace-only message.
    blank = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "   "},
    )
    assert blank.status_code == 400

    # Another user's workspace.
    other = other_client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Hello"},
    )
    assert other.status_code == 404

    # Non-ready workspace.
    queued = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN", "prompt": "Photosynthesis"},
    ).json()
    not_ready = client.post(
        f"/api/workspaces/{queued['workspace_id']}/ask",
        json={"message": "Hello"},
    )
    assert not_ready.status_code == 400

    # Active job blocks chat.
    expand = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": branch["id"]},
    )
    assert expand.status_code == 202
    job_id = expand.json()["job_id"]
    conflict = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Hello"},
    )
    assert conflict.status_code == 409
    assert job_id in conflict.json()["detail"]


def test_ask_seed_context_prepended_only_to_first_turn_after_restart(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    first = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Before restart"},
    )
    assert first.status_code == 200

    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    user = db.get(User, workspace.user_id)
    restart_tutor_session(db, workspace, user, fake_sarvam, reason="source_added")
    db.close()

    second = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "First after restart"},
    )
    assert second.status_code == 200
    first_prompt = fake_sarvam.calls_of("stream_turn")[-1]["input"]
    assert first_prompt.startswith("[Context from the previous tutor session")
    assert "Before restart" in first_prompt
    assert "User question: First after restart" in first_prompt

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    user_messages = [
        message for message in snapshot["messages"] if message["role"] == "user"
    ]
    assert [message["content"] for message in user_messages] == [
        "Before restart",
        "First after restart",
    ]
    assert "Context from the previous tutor session" not in user_messages[-1]["content"]
    assert snapshot["workspace"]["session_epoch"] == 2
    assert snapshot["session"]["session_id"] == "session-3"

    third = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Second after restart"},
    )
    assert third.status_code == 200
    second_prompt = fake_sarvam.calls_of("stream_turn")[-1]["input"]
    assert "Context from the previous tutor session" not in second_prompt
    assert "User question: Second after restart" in second_prompt

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert len(snapshot["messages"]) == 7  # initial + 3 user + 3 assistant


def test_ask_resolves_reused_citation_from_prior_messages(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    first = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "First question"},
    )
    assert first.status_code == 200

    fake_sarvam.tutor_events = [
        {"type": "text-delta", "delta": "Again [cite:kb-1]"},
        {"type": "finish", "finishReason": "stop"},
    ]
    second = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Second question"},
    )
    assert second.status_code == 200
    events = _parse_sse(second.text)
    done = [payload for event, payload in events if event == "done"][0]
    assert done["citations"][0]["cite_id"] == "kb-1"
    assert done["citations"][0]["title"] == "notes.txt"

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["messages"][-1]["content"] == "Again [cite:kb-1]"
    assert snapshot["messages"][-1]["citations"][0]["cite_id"] == "kb-1"


def test_ask_stream_error_does_not_save_partial_assistant_message(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    fake_sarvam.tutor_events = [
        {"type": "text-delta", "delta": "Partial"},
        {"type": "error", "errorText": "tutor exploded"},
    ]

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Will fail"},
    )
    assert response.status_code == 200
    events = _parse_sse(response.text)
    assert [payload["text"] for event, payload in events if event == "delta"] == [
        "Partial"
    ]
    errors = [payload for event, payload in events if event == "error"]
    assert errors == [{"message": "tutor exploded"}]
    assert not any(event == "done" for event, _ in events)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert [message["role"] for message in snapshot["messages"]] == [
        "assistant",
        "user",
    ]
    assert snapshot["messages"][-1]["content"] == "Will fail"


def test_ask_preserves_cite_markers_split_across_deltas(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    fake_sarvam.tutor_events = [
        {
            "type": "data-citations",
            "data": {
                "citations": [
                    {"cite_id": "kb-1", "type": "kb", "label": "notes.txt"}
                ]
            },
        },
        {"type": "text-delta", "delta": "Hi [ci"},
        {"type": "text-delta", "delta": "te:kb-1] there"},
        {"type": "finish", "finishReason": "stop"},
    ]

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Split marker"},
    )
    assert response.status_code == 200
    events = _parse_sse(response.text)
    deltas = "".join(
        payload["text"] for event, payload in events if event == "delta"
    )
    assert deltas == "Hi [cite:kb-1] there"
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["messages"][-1]["content"] == "Hi [cite:kb-1] there"


def test_ask_drops_incomplete_marker_at_flush(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    fake_sarvam.tutor_events = [
        {"type": "text-delta", "delta": "Hi [cite:kb-1"},
        {"type": "finish", "finishReason": "stop"},
    ]

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Incomplete marker"},
    )
    assert response.status_code == 200
    events = _parse_sse(response.text)
    deltas = "".join(
        payload["text"] for event, payload in events if event == "delta"
    )
    assert deltas == "Hi "
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["messages"][-1]["content"] == "Hi"


def test_ask_returns_only_referenced_citations_without_fallback(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    turn_citations = [
        {"cite_id": "kb-1", "type": "kb", "label": "notes.txt", "page": 1},
        {
            "cite_id": "web-1",
            "type": "web",
            "url": "https://example.com/context",
            "title": "Context",
            "snippet": "Extra context.",
        },
    ]
    fake_sarvam.tutor_events = [
        {"type": "data-citations", "data": {"citations": turn_citations}},
        {"type": "text-delta", "delta": "Only the document [cite:kb-1]."},
        {"type": "finish", "finishReason": "stop"},
    ]
    first = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Use one source"},
    )
    assert first.status_code == 200
    first_done = [payload for event, payload in _parse_sse(first.text) if event == "done"][0]
    assert [citation["cite_id"] for citation in first_done["citations"]] == ["kb-1"]

    fake_sarvam.tutor_events = [
        {"type": "data-citations", "data": {"citations": turn_citations}},
        {"type": "text-delta", "delta": "No markers here."},
        {"type": "finish", "finishReason": "stop"},
    ]
    second = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "No sources needed"},
    )
    assert second.status_code == 200
    second_done = [payload for event, payload in _parse_sse(second.text) if event == "done"][0]
    assert second_done["citations"] == []
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["messages"][-1]["content"] == "No markers here."
    assert snapshot["messages"][-1]["citations"] == []


def test_ask_removes_unknown_cite_markers(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    fake_sarvam.tutor_events = [
        {
            "type": "data-citations",
            "data": {
                "citations": [
                    {"cite_id": "kb-1", "type": "kb", "label": "notes.txt"}
                ]
            },
        },
        {
            "type": "text-delta",
            "delta": "Hello [cite:missing] world [cite:kb-1]",
        },
        {"type": "finish", "finishReason": "stop"},
    ]
    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "Unknown marker"},
    )
    assert response.status_code == 200
    done = [payload for event, payload in _parse_sse(response.text) if event == "done"][0]
    assert [citation["cite_id"] for citation in done["citations"]] == ["kb-1"]
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["messages"][-1]["content"] == "Hello world [cite:kb-1]"


def test_ask_prompt_includes_explored_summary_in_map_outline(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    branch = next(node for node in snapshot["nodes"] if node["depth"] == 1)
    db = session_factory()
    node = db.get(Node, uuid.UUID(branch["id"]))
    node.summary = "A concise branch summary."
    node.explored_at = utcnow()
    db.commit()
    db.close()

    response = client.post(
        f"/api/workspaces/{workspace_id}/ask",
        json={"message": "What is explored?"},
    )
    assert response.status_code == 200
    prompt = fake_sarvam.calls_of("stream_turn")[-1]["input"]
    assert "Current map outline:" in prompt
    assert f"- {branch['title']} (explored): A concise branch summary." in prompt
