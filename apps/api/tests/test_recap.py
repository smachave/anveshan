from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select

from app.models import Job, Message, Node, Workspace, WorkspaceEvent, utcnow
from app.services.documents import add_document
from app.services.expansion import expand_node
from app.services.jobs import claim_next_job, enqueue_job, execute_job
from app.services.provisioning import bootstrap_workspace
from app.services.recap import (
    RECAP_KIND,
    build_recap_prompt,
    format_recap_content,
    parse_recap_content,
    recap_workspace,
)

HANDLERS = {
    "bootstrap_workspace": bootstrap_workspace,
    "expand_node": expand_node,
    "add_document": add_document,
    "recap": recap_workspace,
}

RECAP_EVENTS = [
    {
        "type": "data-citations",
        "data": {
            "citations": [
                {
                    "cite_id": "kb-1",
                    "type": "kb",
                    "label": "notes.txt",
                    "page": 2,
                }
            ]
        },
    },
    {
        "type": "text-delta",
        "delta": (
            "## Summary\n\n"
            "You explored light reactions and how plants capture sunlight.\n\n"
            "## Recall questions\n"
            "1. What captures sunlight in the thylakoid?\n"
            "2. Where do light reactions happen?\n"
            "3. Why does photosynthesis matter?"
        ),
    },
    {"type": "finish", "finishReason": "stop"},
]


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
        data={"mode": "document", "language_code": "en-IN", "title": "Test workspace"},
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    created = response.json()
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    return created["workspace_id"], snapshot


def _mark_branch_explored(session_factory, workspace_id):
    db = session_factory()
    try:
        node = db.scalars(
            select(Node)
            .where(
                Node.workspace_id == uuid.UUID(workspace_id),
                Node.depth == 1,
            )
            .order_by(Node.sort_order)
        ).first()
        assert node is not None
        node.explored_at = utcnow()
        node.explanation = "Light reactions happen in the thylakoid membrane."
        node.key_points = ["Captures sunlight", "Produces ATP"]
        db.commit()
        return node.id
    finally:
        db.close()


def test_parse_recap_content_extracts_summary_and_questions():
    summary, questions = parse_recap_content(
        "## Summary\n\nYou explored two branches.\n\n"
        "## Recall questions\n1. First question?\n2. Second question?\n3. Third question?\n4. Extra?"
    )
    assert summary == "You explored two branches."
    assert questions == [
        "First question?",
        "Second question?",
        "Third question?",
    ]


def test_parse_recap_content_handles_plain_text_and_missing_questions():
    summary, questions = parse_recap_content("Just a summary without headings.")
    assert summary == "Just a summary without headings."
    assert questions == []

    summary, questions = parse_recap_content(
        "Summary text\n\nRecall questions:\n- One?\n- Two?"
    )
    assert summary == "Summary text"
    assert questions == ["One?", "Two?"]


def test_format_recap_content_round_trips():
    content = format_recap_content("A short summary.", ["Q1?", "Q2?", "Q3?"])
    summary, questions = parse_recap_content(content)
    assert summary == "A short summary."
    assert questions == ["Q1?", "Q2?", "Q3?"]


def test_build_recap_prompt_includes_explored_nodes(db_session):
    from app.models import User, Workspace

    user = User()
    db_session.add(user)
    db_session.flush()
    workspace = Workspace(
        user_id=user.id,
        title="Test workspace",
        mode="document",
        status="ready",
        language_code="en-IN",
    )
    db_session.add(workspace)
    db_session.flush()
    node = Node(
        workspace_id=workspace.id,
        title="Light Reactions",
        title_normalized="light reactions",
        hook="Capturing sunlight",
        explanation="They happen in the thylakoid.",
        key_points=["Captures light"],
        depth=1,
        sort_order=0,
        origin="document",
        explored_at=utcnow(),
    )
    db_session.add(node)
    db_session.commit()

    prompt = build_recap_prompt(workspace, [node])
    assert "Light Reactions" in prompt
    assert "Capturing sunlight" in prompt
    assert "Captures light" in prompt
    assert "They happen in the thylakoid." in prompt
    assert "exactly 3 recall questions" in prompt
    assert "English (en-IN)" in prompt


def test_recap_endpoint_validates_and_enqueues(
    client, other_client, session_factory, storage, fake_sarvam
):
    queued = client.post(
        "/api/workspaces",
        data={"mode": "web", "language_code": "en-IN", "prompt": "Photosynthesis"},
    ).json()
    not_ready = client.post(f"/api/workspaces/{queued['workspace_id']}/recap")
    assert not_ready.status_code == 400
    db = session_factory()
    try:
        job = db.get(Job, uuid.UUID(queued["job_id"]))
        job.status = "done"
        db.commit()
    finally:
        db.close()
    assert client.delete(f"/api/workspaces/{queued['workspace_id']}").status_code == 204

    workspace_id, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    no_explored = client.post(f"/api/workspaces/{workspace_id}/recap")
    assert no_explored.status_code == 400
    assert "explore at least one branch" in no_explored.json()["detail"].lower()

    _mark_branch_explored(session_factory, workspace_id)
    other = other_client.post(f"/api/workspaces/{workspace_id}/recap")
    assert other.status_code == 404

    response = client.post(f"/api/workspaces/{workspace_id}/recap")
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["active_job"]["id"] == job_id
    assert snapshot["active_job"]["type"] == "recap"

    conflict = client.post(f"/api/workspaces/{workspace_id}/recap")
    assert conflict.status_code == 409
    assert job_id in conflict.json()["detail"]


def test_recap_job_stores_message_and_snapshot_recap(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _ = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    _mark_branch_explored(session_factory, workspace_id)
    fake_sarvam.tutor_events = RECAP_EVENTS

    response = client.post(f"/api/workspaces/{workspace_id}/recap")
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    recap = snapshot["recap"]
    assert recap is not None
    assert "You explored light reactions" in recap["summary"]
    assert recap["recall_questions"] == [
        "What captures sunlight in the thylakoid?",
        "Where do light reactions happen?",
        "Why does photosynthesis matter?",
    ]
    assert "## Summary" in recap["content"]

    recap_messages = [
        message for message in snapshot["messages"] if message.get("kind") == RECAP_KIND
    ]
    assert len(recap_messages) == 1
    assert recap_messages[0]["role"] == "assistant"
    assert recap_messages[0]["id"] == recap["message_id"]
    assert recap_messages[0]["citations"][0]["kind"] == "document"
    assert recap_messages[0]["citations"][0]["title"] == "notes.txt"

    session_calls = fake_sarvam.calls_of("create_tutor_session")
    assert session_calls[-1]["metadata"] == {
        "workspace_id": workspace_id,
        "role": "recap",
    }
    stream_calls = fake_sarvam.calls_of("stream_turn")
    assert "Branch One" in stream_calls[-1]["input"]
    assert fake_sarvam.calls_of("delete_session")

    db = session_factory()
    try:
        job = db.get(Job, uuid.UUID(job_id))
        assert job is not None and job.status == "done"
        assert job.result["message_id"] == recap["message_id"]
        assert job.result["nodes_used"] == 1
    finally:
        db.close()


def test_recap_job_is_idempotent(client, session_factory, storage, fake_sarvam):
    workspace_id, _ = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    _mark_branch_explored(session_factory, workspace_id)
    fake_sarvam.tutor_events = RECAP_EVENTS
    job_id = client.post(f"/api/workspaces/{workspace_id}/recap").json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    stream_calls_before = len(fake_sarvam.calls_of("stream_turn"))
    db = session_factory()
    try:
        job = db.get(Job, uuid.UUID(job_id))
        workspace = db.get(Workspace, uuid.UUID(workspace_id))
        result = recap_workspace(db, job, fake_sarvam, storage)
        assert result["message_id"] == job.result["message_id"]
        assert len(fake_sarvam.calls_of("stream_turn")) == stream_calls_before
        assert workspace is not None
    finally:
        db.close()


def test_recap_failure_is_non_fatal_and_adds_notice(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _ = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    _mark_branch_explored(session_factory, workspace_id)
    fake_sarvam.fail_tutor_turn = RuntimeError("tutor down")
    job_id = client.post(f"/api/workspaces/{workspace_id}/recap").json()["job_id"]

    _run_job(job_id, session_factory, fake_sarvam, storage)
    db = session_factory()
    try:
        job = db.get(Job, uuid.UUID(job_id))
        assert job is not None
        assert job.status == "queued"
        assert job.attempts == 1
        job.run_after = utcnow() - timedelta(seconds=1)
        db.commit()
    finally:
        db.close()

    _run_job(job_id, session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["last_job"]["status"] == "failed"
    assert snapshot["recap"] is None
    assert any(
        "Could not create recap" in notice["message"]
        for notice in snapshot["notices"]
    )
    db = session_factory()
    try:
        messages = list(
            db.scalars(
                select(Message).where(
                    Message.workspace_id == uuid.UUID(workspace_id),
                    Message.kind == RECAP_KIND,
                )
            ).all()
        )
        assert messages == []
        events = list(
            db.scalars(
                select(WorkspaceEvent).where(
                    WorkspaceEvent.workspace_id == uuid.UUID(workspace_id)
                )
            ).all()
        )
        assert any("Could not create recap" in event.message for event in events)
    finally:
        db.close()
