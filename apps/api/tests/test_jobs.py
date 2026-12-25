from __future__ import annotations

from datetime import timedelta

from app.models import Job, User, Workspace, utcnow
from app.services.jobs import (
    UnrecoverableJobError,
    claim_next_job,
    enqueue_job,
    execute_job,
)


def _make_workspace(db, user_id=None):
    if user_id is None:
        user = User()
        db.add(user)
        db.flush()
        user_id = user.id
    workspace = Workspace(
        user_id=user_id,
        title="Job test",
        mode="web",
        status="queued",
        language_code="en-IN",
    )
    db.add(workspace)
    db.flush()
    return workspace


def test_two_workers_do_not_claim_same_job(session_factory):
    db = session_factory()
    workspace = _make_workspace(db)
    job = enqueue_job(db, job_type="bootstrap_workspace", workspace_id=workspace.id)
    db.commit()
    job_id = job.id
    db.close()

    worker_a = session_factory()
    worker_b = session_factory()
    try:
        claimed_a = claim_next_job(worker_a)
        assert claimed_a is not None
        assert claimed_a.id == job_id
        assert claimed_a.status == "running"
        assert claimed_a.locked_at is not None

        claimed_b = claim_next_job(worker_b)
        assert claimed_b is None
    finally:
        worker_a.close()
        worker_b.close()


def test_claim_skips_future_jobs_and_claims_distinct_jobs(session_factory):
    db = session_factory()
    future = enqueue_job(
        db,
        job_type="bootstrap_workspace",
        workspace_id=None,
        run_after=utcnow() + timedelta(hours=1),
    )
    first = enqueue_job(db, job_type="bootstrap_workspace", workspace_id=None)
    second = enqueue_job(db, job_type="bootstrap_workspace", workspace_id=None)
    db.commit()
    future_id, first_id, second_id = future.id, first.id, second.id
    db.close()

    worker_a = session_factory()
    worker_b = session_factory()
    try:
        claimed_a = claim_next_job(worker_a)
        claimed_b = claim_next_job(worker_b)
        assert claimed_a is not None and claimed_b is not None
        assert {claimed_a.id, claimed_b.id} == {first_id, second_id}
        assert future_id not in {claimed_a.id, claimed_b.id}
        assert claim_next_job(worker_a) is None
    finally:
        worker_a.close()
        worker_b.close()


def test_job_retries_then_fails_and_marks_workspace_error(session_factory, storage, fake_sarvam):
    db = session_factory()
    workspace = _make_workspace(db)
    job = enqueue_job(
        db,
        job_type="bootstrap_workspace",
        workspace_id=workspace.id,
        max_attempts=2,
    )
    db.commit()
    job_id = job.id
    workspace_id = workspace.id
    db.close()

    def failing_handler(db, job, sarvam, storage):
        raise RuntimeError("temporary failure")

    handlers = {"bootstrap_workspace": failing_handler}

    # First attempt: queued again with backoff.
    db = session_factory()
    claimed = claim_next_job(db)
    db.close()
    assert claimed is not None and claimed.id == job_id
    execute_job(job_id, session_factory, fake_sarvam, storage, handlers)

    db = session_factory()
    job = db.get(Job, job_id)
    assert job.status == "queued"
    assert job.attempts == 1
    assert job.run_after > utcnow()
    assert job.error_message == "temporary failure"
    assert db.get(Workspace, workspace_id).status == "queued"
    # Make it immediately claimable for the second attempt.
    job.run_after = utcnow() - timedelta(seconds=1)
    db.commit()
    db.close()

    # Second attempt reaches max_attempts and fails the workspace.
    db = session_factory()
    claimed = claim_next_job(db)
    db.close()
    assert claimed is not None and claimed.id == job_id
    execute_job(job_id, session_factory, fake_sarvam, storage, handlers)

    db = session_factory()
    job = db.get(Job, job_id)
    workspace = db.get(Workspace, workspace_id)
    assert job.status == "failed"
    assert job.attempts == 2
    assert workspace.status == "error"
    assert workspace.error_message == "temporary failure"
    db.close()


def test_unrecoverable_job_fails_immediately(session_factory, storage, fake_sarvam):
    db = session_factory()
    workspace = _make_workspace(db)
    job = enqueue_job(
        db,
        job_type="bootstrap_workspace",
        workspace_id=workspace.id,
        max_attempts=3,
    )
    db.commit()
    job_id = job.id
    workspace_id = workspace.id
    db.close()

    def unrecoverable_handler(db, job, sarvam, storage):
        raise UnrecoverableJobError("bad input")

    db = session_factory()
    claimed = claim_next_job(db)
    db.close()
    assert claimed is not None
    execute_job(
        job_id,
        session_factory,
        fake_sarvam,
        storage,
        {"bootstrap_workspace": unrecoverable_handler},
    )

    db = session_factory()
    job = db.get(Job, job_id)
    workspace = db.get(Workspace, workspace_id)
    assert job.status == "failed"
    assert job.attempts == 1
    assert workspace.status == "error"
    assert workspace.error_message == "bad input"
    db.close()
