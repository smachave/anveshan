from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.models import (
    Job,
    MapEvent,
    Message,
    Node,
    Source,
    Workspace,
    utcnow,
)
from app.schemas.map import MapPatch
from app.services.expansion import (
    MAX_NODES,
    _derive_summary,
    _normalize_summary,
    expand_node,
    validate_expand_patch,
)
from app.services.jobs import claim_next_job, execute_job
from app.services.map_builder import MapValidationError
from app.services.provisioning import bootstrap_workspace

HANDLERS = {
    "bootstrap_workspace": bootstrap_workspace,
    "expand_node": expand_node,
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


def _create_document_workspace(client, mode="document"):
    response = client.post(
        "/api/workspaces",
        data={"mode": mode, "language_code": "en-IN", "title": "Test workspace"},
        files={"file": ("notes.txt", b"Anveshan test notes", "text/plain")},
    )
    assert response.status_code == 202
    return response.json()


def _setup_ready_workspace(client, session_factory, storage, fake_sarvam):
    created = _create_document_workspace(client)
    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{created['workspace_id']}").json()
    assert snapshot["workspace"]["status"] == "ready"
    root = next(node for node in snapshot["nodes"] if node["depth"] == 0)
    branches = [node for node in snapshot["nodes"] if node["depth"] == 1]
    return created["workspace_id"], root, branches, snapshot


def _child(title: str, hook: str = "A child hook") -> dict:
    return {
        "title": title,
        "hook": hook,
        "suggested_questions": ["A child question?"],
        "source_refs": [{"ref": "notes.txt", "quote": None}],
    }


def _expand_patch(
    node_id,
    *,
    explanation: str | None = "A clear explanation of the branch.",
    summary: str | None = None,
    key_points: list[str] | None = None,
    children: list[dict] | None = None,
    suggested_questions: list[str] | None = None,
    action: str = "expand",
    root: dict | None = None,
    target_node_id: str | None = None,
) -> dict:
    return {
        "action": action,
        "target_node_id": str(node_id) if target_node_id is None else target_node_id,
        "root": root,
        "target_explanation": explanation,
        "target_summary": summary,
        "key_points": key_points or [],
        "children": children or [],
        "suggested_questions": suggested_questions or [],
    }


def _workspace() -> Workspace:
    return Workspace(
        user_id=uuid.uuid4(),
        title="Test workspace",
        mode="document",
        status="ready",
        language_code="en-IN",
    )


def _node(title: str, *, depth: int = 1) -> Node:
    return Node(
        id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        title=title,
        title_normalized=title.lower(),
        hook=f"{title} hook",
        depth=depth,
    )


# --- Validation -----------------------------------------------------------


def test_validate_expand_patch_accepts_valid_patch():
    target = _node("Branch One")
    patch = MapPatch.model_validate(
        _expand_patch(
            target.id,
            explanation="  A clear explanation.\n\n\n\nSecond paragraph.  ",
            key_points=["  Point one ", "point one", "", "Point two"],
            children=[_child("Child A"), _child("Child B")],
            suggested_questions=["What next?", "What next?"],
        )
    )
    normalized = validate_expand_patch(patch, _workspace(), target, [])
    assert normalized.action == "expand"
    assert normalized.target_node_id == str(target.id)
    assert normalized.root is None
    assert normalized.target_explanation == (
        "A clear explanation.\n\nSecond paragraph."
    )
    assert normalized.key_points == ["Point one", "Point two"]
    assert [child.title for child in normalized.children] == ["Child A", "Child B"]
    assert normalized.suggested_questions == ["What next?"]


def test_normalize_summary_strips_markdown_and_collapses_whitespace():
    assert _normalize_summary("  ## **Light**   reactions\n\nSee [notes](https://x.test) `now`.  ") == (
        "Light reactions See notes now."
    )
    assert _normalize_summary("   ") == ""
    assert _normalize_summary(None) == ""


def test_normalize_summary_cuts_at_last_sentence_boundary_under_limit():
    text = "First sentence. " + ("word " * 100) + "Final sentence."
    normalized = _normalize_summary(text)
    assert len(normalized) <= 400
    assert normalized == "First sentence."

    long_single = "a" * 500
    assert len(_normalize_summary(long_single)) == 400


def test_normalize_summary_ignores_cite_markers_for_length():
    marker = "[cite:https://example.com/a-very-long-source-url]"
    text = ("a" * 395) + " " + marker
    normalized = _normalize_summary(text)
    assert normalized == text
    assert normalized.endswith(marker)


def test_derive_summary_takes_first_two_sentences():
    explanation = (
        "## Heading\n\nFirst sentence here. Second sentence here. "
        "Third sentence should not appear."
    )
    assert _derive_summary(explanation) == (
        "Heading First sentence here. Second sentence here."
    )


def test_validate_expand_patch_uses_summary_and_derives_fallback():
    target = _node("Branch One")
    patch = MapPatch.model_validate(
        _expand_patch(
            target.id,
            explanation="First sentence. Second sentence. Third sentence.",
            summary="**Short** summary.",
        )
    )
    normalized = validate_expand_patch(patch, _workspace(), target, [])
    assert normalized.target_summary == "Short summary."

    patch = MapPatch.model_validate(
        _expand_patch(
            target.id,
            explanation="First sentence. Second sentence. Third sentence.",
        )
    )
    normalized = validate_expand_patch(patch, _workspace(), target, [])
    assert normalized.target_summary == "First sentence. Second sentence."


def test_validate_expand_patch_rejects_target_mismatch():
    target = _node("Branch One")
    patch = MapPatch.model_validate(
        _expand_patch(target.id, target_node_id=str(uuid.uuid4()))
    )
    with pytest.raises(MapValidationError, match="target_node_id"):
        validate_expand_patch(patch, _workspace(), target, [])


def test_validate_expand_patch_rejects_empty_explanation():
    target = _node("Branch One")
    patch = MapPatch.model_validate(_expand_patch(target.id, explanation="   "))
    with pytest.raises(MapValidationError, match="target_explanation"):
        validate_expand_patch(patch, _workspace(), target, [])


def test_validate_expand_patch_rejects_wrong_action_and_root():
    target = _node("Branch One")
    patch = MapPatch.model_validate(_expand_patch(target.id, action="initial"))
    with pytest.raises(MapValidationError, match="action"):
        validate_expand_patch(patch, _workspace(), target, [])

    patch = MapPatch.model_validate(
        _expand_patch(
            target.id,
            root={"title": "Root", "overview": "Overview"},
        )
    )
    with pytest.raises(MapValidationError, match="root"):
        validate_expand_patch(patch, _workspace(), target, [])


def test_validate_expand_patch_drops_duplicate_parent_and_existing_children():
    target = _node("Branch One")
    existing = [_node("Existing Child")]
    patch = MapPatch.model_validate(
        _expand_patch(
            target.id,
            children=[
                _child("Branch One"),
                _child("existing child"),
                _child("  Child   A "),
                _child("child a"),
                _child(""),
                _child("Child C"),
            ],
        )
    )
    normalized = validate_expand_patch(patch, _workspace(), target, existing)
    assert [child.title for child in normalized.children] == [
        "Child A",
        "Child C",
    ]

    patch = MapPatch.model_validate(
        _expand_patch(target.id, children=[_child("Child B", hook="   ")])
    )
    normalized = validate_expand_patch(patch, _workspace(), target, existing)
    assert normalized.children == []


def test_validate_expand_patch_truncates_children_to_five():
    target = _node("Branch One")
    children = [_child(f"Child {index}") for index in range(1, 7)]
    patch = MapPatch.model_validate(_expand_patch(target.id, children=children))
    normalized = validate_expand_patch(patch, _workspace(), target, [])
    assert [child.title for child in normalized.children] == [
        "Child 1",
        "Child 2",
        "Child 3",
        "Child 4",
        "Child 5",
    ]


def test_validate_expand_patch_forces_children_empty_at_depth_five():
    target = _node("Deep Branch", depth=5)
    patch = MapPatch.model_validate(
        _expand_patch(target.id, children=[_child("Child A")])
    )
    normalized = validate_expand_patch(patch, _workspace(), target, [])
    assert normalized.children == []
    assert normalized.target_explanation


def test_validate_expand_patch_truncates_to_remaining_budget():
    target = _node("Branch One")
    children = [_child(f"Child {index}") for index in range(1, 5)]
    patch = MapPatch.model_validate(_expand_patch(target.id, children=children))

    normalized = validate_expand_patch(
        patch, _workspace(), target, [], remaining_budget=2
    )
    assert [child.title for child in normalized.children] == ["Child 1", "Child 2"]

    normalized = validate_expand_patch(
        patch, _workspace(), target, [], remaining_budget=0
    )
    assert normalized.children == []


# --- Endpoint -------------------------------------------------------------


def test_expand_endpoint_enqueues_job_and_returns_409_while_active(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]

    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"], "question": "  Why does this matter?  "},
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["active_job"]["id"] == job_id
    assert snapshot["active_job"]["type"] == "expand_node"
    assert snapshot["active_job"]["payload"] == {
        "node_id": target["id"],
        "question": "Why does this matter?",
    }
    assert snapshot["last_job"]["id"] == job_id

    conflict = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    assert conflict.status_code == 409
    assert job_id in conflict.json()["detail"]


def test_expand_endpoint_validates_workspace_node_and_status(
    client, other_client, session_factory, storage, fake_sarvam
):
    created = _create_document_workspace(client)
    workspace_id = created["workspace_id"]
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "queued"

    # Workspace is not ready yet.
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": str(uuid.uuid4())},
    )
    assert response.status_code == 404

    _run_job(created["job_id"], session_factory, fake_sarvam, storage)
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    branch = next(node for node in snapshot["nodes"] if node["depth"] == 1)

    # Unknown node in this workspace.
    missing = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": str(uuid.uuid4())},
    )
    assert missing.status_code == 404

    # Another user's workspace.
    other = other_client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": branch["id"]},
    )
    assert other.status_code == 404

    # Invalid body.
    invalid = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": "not-a-uuid"},
    )
    assert invalid.status_code == 422

    # Non-ready workspace with an existing node.
    db = session_factory()
    workspace = db.get(Workspace, uuid.UUID(workspace_id))
    workspace.status = "building_map"
    db.commit()
    db.close()
    not_ready = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": branch["id"]},
    )
    assert not_ready.status_code == 400


# --- Job ------------------------------------------------------------------


def test_expand_job_updates_target_and_inserts_children(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, root, branches, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="## Light reactions\n\nThey happen in the **thylakoid**.",
        summary="Light reactions happen in the thylakoid.",
        key_points=["Captures sunlight", "Produces ATP"],
        children=[_child("Photosystem II"), _child("Photosystem I")],
        suggested_questions=["What is the electron transport chain?"],
    )

    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"], "question": "How does it work?"},
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["graph_version"] == 2
    assert snapshot["active_job"] is None
    assert snapshot["last_job"]["id"] == job_id
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["last_job"]["result"]["children_added"] == 2

    nodes = snapshot["nodes"]
    updated = next(node for node in nodes if node["id"] == target["id"])
    assert updated["explanation"] == (
        "## Light reactions\n\nThey happen in the **thylakoid**."
    )
    assert updated["summary"] == "Light reactions happen in the thylakoid."
    assert updated["key_points"] == ["Captures sunlight", "Produces ATP"]
    assert updated["suggested_questions"] == [
        "What is the electron transport chain?"
    ]
    assert updated["explored_at"] is not None

    new_children = [
        node for node in nodes if node["parent_id"] == target["id"]
    ]
    assert [child["title"] for child in new_children] == [
        "Photosystem II",
        "Photosystem I",
    ]
    assert all(child["depth"] == 2 for child in new_children)
    assert all(child["created_by_job_id"] == job_id for child in new_children)
    assert all(child["origin"] == "document" for child in new_children)
    assert all(child["explored_at"] is None for child in new_children)
    assert all(child["summary"] is None for child in new_children)

    # Target keeps its original source (deduped) and new children get sources.
    target_sources = [
        source for source in snapshot["sources"] if source["node_id"] == target["id"]
    ]
    assert len(target_sources) == 1
    for child in new_children:
        child_sources = [
            source
            for source in snapshot["sources"]
            if source["node_id"] == child["id"]
        ]
        assert len(child_sources) == 1
        assert child_sources[0]["verified"] is True

    messages = snapshot["messages"]
    user_messages = [message for message in messages if message["role"] == "user"]
    assert len(user_messages) == 1
    assert user_messages[0]["content"] == "How does it work?"
    assert user_messages[0]["node_id"] == target["id"]
    guide = messages[-1]
    assert guide["role"] == "assistant"
    assert guide["node_id"] == target["id"]
    assert "Photosystem II" in guide["content"]

    db = session_factory()
    map_events = list(
        db.scalars(
            select(MapEvent).where(MapEvent.workspace_id == uuid.UUID(workspace_id))
        ).all()
    )
    expand_events = [event for event in map_events if event.type == "expand_node"]
    assert len(expand_events) == 1
    assert expand_events[0].node_id == uuid.UUID(target["id"])
    assert expand_events[0].patch["action"] == "expand"
    assert len(expand_events[0].patch["children"]) == 2
    db.close()

    # Prompt includes the branch context and question.
    prompt = fake_sarvam.calls_of("run_structured_turn")[-1]["input"]
    assert "Target node title: Branch One" in prompt
    assert "Ancestor path: Test workspace → Branch One" in prompt
    assert "Existing child titles: none" in prompt
    assert "User follow-up question: How does it work?" in prompt
    assert "Current depth: 1" in prompt
    assert "Remaining node budget: 75" in prompt
    assert f"Target node ID: {target['id']}" in prompt

    # Builder session is fresh and cleaned up.
    builder_sessions = fake_sarvam.calls_of("create_builder_session")
    assert len(builder_sessions) == 2
    assert builder_sessions[-1]["metadata"]["node_id"] == target["id"]
    assert len(fake_sarvam.calls_of("delete_session")) == 2


def test_expand_job_without_question_creates_only_assistant_message(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="Explanation only.",
        children=[],
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    messages = snapshot["messages"]
    assert [message["role"] for message in messages] == ["assistant", "assistant"]
    assert messages[-1]["node_id"] == target["id"]
    assert snapshot["last_job"]["result"]["children_added"] == 0


def test_failed_expand_leaves_map_unchanged_and_retries_once(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.fail_builder_turn = RuntimeError("builder exploded")

    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"], "question": "Why?"},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    # First failure retries (max_attempts=2), leaving the map untouched.
    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["error_message"] is None
    assert snapshot["workspace"]["graph_version"] == 1
    assert snapshot["active_job"]["id"] == job_id
    assert snapshot["active_job"]["status"] == "queued"
    assert snapshot["active_job"]["attempts"] == 1
    assert len(snapshot["nodes"]) == len(snapshot_before["nodes"])
    unchanged = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert unchanged["explanation"] is None
    assert unchanged["explored_at"] is None

    # Second failure marks the job failed but keeps the workspace ready.
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["error_message"] is None
    assert snapshot["workspace"]["graph_version"] == 1
    assert snapshot["active_job"] is None
    assert snapshot["last_job"]["id"] == job_id
    assert snapshot["last_job"]["status"] == "failed"
    assert "builder exploded" in snapshot["last_job"]["error_message"]
    assert len(snapshot["nodes"]) == len(snapshot_before["nodes"])
    unchanged = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert unchanged["explanation"] is None
    assert unchanged["explored_at"] is None
    assert any(
        "Could not expand branch" in notice["message"]
        for notice in snapshot["notices"]
    )

    db = session_factory()
    assert (
        db.scalars(
            select(MapEvent).where(
                MapEvent.workspace_id == uuid.UUID(workspace_id),
                MapEvent.type == "expand_node",
            )
        ).all()
        == []
    )
    db.close()

    # Retrying after the failure succeeds and adds nodes once.
    fake_sarvam.fail_builder_turn = None
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="Recovered explanation.",
        children=[_child("Recovered Child")],
    )
    retry = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"], "question": "Why?"},
    )
    assert retry.status_code == 202
    retry_job_id = retry.json()["job_id"]
    _run_job(retry_job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["graph_version"] == 2
    assert snapshot["last_job"]["id"] == retry_job_id
    assert snapshot["last_job"]["status"] == "done"
    updated = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert updated["explanation"] == "Recovered explanation."
    children = [node for node in snapshot["nodes"] if node["parent_id"] == target["id"]]
    assert [child["title"] for child in children] == ["Recovered Child"]


def test_invalid_expand_patch_leaves_map_unchanged(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, snapshot_before = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.builder_output = _expand_patch(target["id"], explanation="   ")

    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    job_id = response.json()["job_id"]
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.max_attempts = 1
    db.commit()
    db.close()
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["status"] == "ready"
    assert snapshot["workspace"]["graph_version"] == 1
    assert snapshot["last_job"]["status"] == "failed"
    assert "Invalid expansion" in snapshot["last_job"]["error_message"]
    assert len(snapshot["nodes"]) == len(snapshot_before["nodes"])
    unchanged = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert unchanged["explanation"] is None
    assert unchanged["explored_at"] is None


def test_expand_job_is_idempotent_on_retry(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="Explanation.",
        children=[_child("Child A")],
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["graph_version"] == 2
    assert len(snapshot["nodes"]) == 6
    turn_calls = len(fake_sarvam.calls_of("run_structured_turn"))

    # Simulate the job being retried after it already succeeded.
    db = session_factory()
    job = db.get(Job, uuid.UUID(job_id))
    job.status = "queued"
    job.attempts = 0
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["workspace"]["graph_version"] == 2
    assert len(snapshot["nodes"]) == 6
    assert len(fake_sarvam.calls_of("run_structured_turn")) == turn_calls
    db = session_factory()
    expand_events = db.scalars(
        select(MapEvent).where(
            MapEvent.workspace_id == uuid.UUID(workspace_id),
            MapEvent.type == "expand_node",
        )
    ).all()
    assert len(expand_events) == 1
    db.close()


def test_expand_source_deduplication(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    child_with_ref = _child("Child A")
    child_with_ref["source_refs"] = [{"ref": "notes.txt", "quote": None}]
    child_without_refs = _child("Child B")
    child_without_refs["source_refs"] = []
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="Explanation.",
        children=[child_with_ref, child_without_refs],
    )
    fake_sarvam.builder_citations = [
        {
            "cite_id": "kb-1",
            "type": "kb",
            "label": "notes.txt",
            "page": 1,
        },
        {
            "cite_id": "kb-1-dup",
            "type": "kb",
            "label": "notes.txt",
            "page": 1,
        },
        {
            "cite_id": "web-1",
            "type": "web",
            "url": "https://example.com/extra",
            "title": "Extra",
            "snippet": "Extra context.",
        },
    ]
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    target_sources = [
        source for source in snapshot["sources"] if source["node_id"] == target["id"]
    ]
    # Existing notes.txt source is kept once; the web source is added once.
    assert len(target_sources) == 2
    assert {source["kind"] for source in target_sources} == {"document", "web"}

    child_a = next(node for node in snapshot["nodes"] if node["title"] == "Child A")
    child_a_sources = [
        source for source in snapshot["sources"] if source["node_id"] == child_a["id"]
    ]
    # Per-child refs matched reliably: only the document source is attached.
    assert len(child_a_sources) == 1
    assert child_a_sources[0]["kind"] == "document"

    child_b = next(node for node in snapshot["nodes"] if node["title"] == "Child B")
    child_b_sources = [
        source for source in snapshot["sources"] if source["node_id"] == child_b["id"]
    ]
    # No per-child refs: all deduped turn citations are attached.
    assert len(child_b_sources) == 2
    assert {source["kind"] for source in child_b_sources} == {"document", "web"}


def test_expand_resolves_inline_citation_markers_to_source_ids(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, _root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation=(
            "Plants make food [cite:notes.txt]. "
            "Extra detail [cite:https://example.com/extra]. "
            "Unknown claim [cite:missing.txt]."
        ),
        summary="Plants make food [cite:notes.txt].",
        key_points=[
            "Uses sunlight [cite:notes.txt]",
            "Unresolved [cite:made-up]",
        ],
        children=[],
    )
    fake_sarvam.builder_citations = [
        {
            "cite_id": "kb-1",
            "type": "kb",
            "label": "notes.txt",
            "page": 1,
        },
        {
            "cite_id": "web-1",
            "type": "web",
            "url": "https://example.com/extra",
            "title": "Extra",
            "snippet": "Extra context.",
        },
    ]
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    target_sources = [
        source for source in snapshot["sources"] if source["node_id"] == target["id"]
    ]
    document_source = next(
        source for source in target_sources if source["kind"] == "document"
    )
    web_source = next(source for source in target_sources if source["kind"] == "web")
    assert len(target_sources) == 2

    updated = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert updated["explanation"] == (
        f"Plants make food [cite:{document_source['id']}]. "
        f"Extra detail [cite:{web_source['id']}]. Unknown claim."
    )
    assert updated["summary"] == f"Plants make food [cite:{document_source['id']}]."
    assert updated["key_points"] == [
        f"Uses sunlight [cite:{document_source['id']}]",
        "Unresolved",
    ]

    guide = snapshot["messages"][-1]
    assert guide["role"] == "assistant"
    assert "[cite:" not in guide["content"]

    prompt = fake_sarvam.calls_of("run_structured_turn")[-1]["input"]
    assert "[cite:<ref>]" in prompt
    assert "Do not add a separate Sources list" in prompt


def test_expand_job_enforces_depth_five(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, root, branches, _snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    db = session_factory()
    parent_id = uuid.UUID(branches[0]["id"])
    deep_node = None
    for depth in range(2, 6):
        node = Node(
            workspace_id=uuid.UUID(workspace_id),
            parent_id=parent_id,
            title=f"Depth {depth}",
            title_normalized=f"depth {depth}",
            hook=f"Depth {depth} hook",
            depth=depth,
            sort_order=0,
            origin="document",
        )
        db.add(node)
        db.flush()
        parent_id = node.id
        deep_node = node
    assert deep_node is not None
    deep_id = str(deep_node.id)
    db.commit()
    db.close()

    fake_sarvam.builder_output = _expand_patch(
        deep_id,
        explanation="Deepest explanation.",
        children=[_child("Should Not Appear")],
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": deep_id},
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["last_job"]["result"]["children_added"] == 0
    updated = next(node for node in snapshot["nodes"] if node["id"] == deep_id)
    assert updated["explanation"] == "Deepest explanation."
    assert updated["explored_at"] is not None
    assert not any(node["title"] == "Should Not Appear" for node in snapshot["nodes"])


def test_expand_job_enforces_node_budget(
    client, session_factory, storage, fake_sarvam
):
    workspace_id, root, branches, snapshot = _setup_ready_workspace(
        client, session_factory, storage, fake_sarvam
    )
    target = branches[0]
    db = session_factory()
    existing_count = len(snapshot["nodes"])
    for index in range(MAX_NODES - existing_count):
        db.add(
            Node(
                workspace_id=uuid.UUID(workspace_id),
                parent_id=uuid.UUID(root["id"]),
                title=f"Filler {index}",
                title_normalized=f"filler {index}",
                hook="Filler hook",
                depth=1,
                sort_order=100 + index,
                origin="document",
            )
        )
    db.commit()
    db.close()

    fake_sarvam.builder_output = _expand_patch(
        target["id"],
        explanation="Budget exhausted explanation.",
        children=[_child("Should Not Appear")],
    )
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    _run_job(job_id, session_factory, fake_sarvam, storage)

    snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
    assert snapshot["last_job"]["status"] == "done"
    assert snapshot["last_job"]["result"]["children_added"] == 0
    assert len(snapshot["nodes"]) == MAX_NODES
    updated = next(node for node in snapshot["nodes"] if node["id"] == target["id"])
    assert updated["explanation"] == "Budget exhausted explanation."
    assert not any(node["title"] == "Should Not Appear" for node in snapshot["nodes"])
