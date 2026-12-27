from __future__ import annotations

import uuid

from app.models import Node, User, Workspace
from app.scripts.backfill_summaries import backfill_summaries


def test_backfill_summaries_fills_only_explored_nodes_without_summary(
    session_factory,
):
    db = session_factory()
    user = User(id=uuid.uuid4())
    db.add(user)
    db.flush()
    workspace = Workspace(
        user_id=user.id,
        title="Backfill workspace",
        mode="document",
        status="ready",
        language_code="en-IN",
    )
    db.add(workspace)
    db.flush()
    explored = Node(
        workspace_id=workspace.id,
        title="Explored",
        title_normalized="explored",
        hook="Explored hook",
        explanation="First sentence. Second sentence. Third sentence.",
        summary=None,
        depth=1,
    )
    unexplored = Node(
        workspace_id=workspace.id,
        title="Unexplored",
        title_normalized="unexplored",
        hook="Unexplored hook",
        explanation=None,
        summary=None,
        depth=1,
    )
    db.add_all([explored, unexplored])
    db.commit()

    updated = backfill_summaries(db)
    assert updated == 1

    db.expire_all()
    assert db.get(Node, explored.id).summary == "First sentence. Second sentence."
    assert db.get(Node, unexplored.id).summary is None

    # Idempotent: a second run updates nothing.
    assert backfill_summaries(db) == 0
    db.close()
