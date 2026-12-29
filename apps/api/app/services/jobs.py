from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.models import Job, Workspace, WorkspaceEvent, utcnow
from app.services.sarvam import SarvamService
from app.services.storage import Storage

logger = logging.getLogger(__name__)

JobHandler = Callable[[Session, Job, SarvamService, Storage], dict[str, Any]]

# Job types whose failure should not put the whole workspace into the error state.
NON_FATAL_JOB_TYPES = {"expand_node", "add_document", "delete_document", "recap"}


class UnrecoverableJobError(RuntimeError):
    """Raised when retrying a job cannot succeed."""


def enqueue_job(
    db: Session,
    *,
    job_type: str,
    workspace_id: Any | None = None,
    payload: dict[str, Any] | None = None,
    max_attempts: int = 3,
    run_after: datetime | None = None,
) -> Job:
    job = Job(
        workspace_id=workspace_id,
        type=job_type,
        status="queued",
        payload=payload or {},
        max_attempts=max_attempts,
        run_after=run_after or utcnow(),
    )
    db.add(job)
    db.flush()
    return job


def claim_next_job(db: Session) -> Job | None:
    """Claim one queued job using FOR UPDATE SKIP LOCKED."""
    stmt = (
        select(Job)
        .where(Job.status == "queued", Job.run_after <= func.now())
        .order_by(Job.run_after, Job.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    job = db.execute(stmt).scalar_one_or_none()
    if job is None:
        return None
    now = utcnow()
    job.status = "running"
    job.locked_at = now
    job.updated_at = now
    db.commit()
    db.refresh(job)
    return job


def _backoff_seconds(attempts: int) -> int:
    return min(60, 5 * (2 ** max(0, attempts - 1)))


def execute_job(
    job_id: Any,
    session_factory: sessionmaker[Session],
    sarvam: SarvamService,
    storage: Storage,
    handlers: Mapping[str, JobHandler],
) -> None:
    db = session_factory()
    try:
        job = db.get(Job, job_id)
        if job is None or job.status != "running":
            return
        handler = handlers.get(job.type)
        try:
            if handler is None:
                raise UnrecoverableJobError(f"Unknown job type: {job.type}")
            result = handler(db, job, sarvam, storage)
            job.status = "done"
            job.result = result
            job.error_message = None
            job.locked_at = None
            job.updated_at = utcnow()
            db.commit()
        except Exception as exc:  # noqa: BLE001 - job failures are recorded, not raised
            logger.exception("Job %s (%s) failed", job_id, job.type)
            db.rollback()
            job = db.get(Job, job_id)
            if job is None:
                return
            job.attempts = (job.attempts or 0) + 1
            job.error_message = str(exc)[:4000]
            job.locked_at = None
            job.updated_at = utcnow()
            unrecoverable = isinstance(exc, UnrecoverableJobError)
            if unrecoverable or job.attempts >= job.max_attempts:
                job.status = "failed"
                if job.workspace_id is not None:
                    workspace = db.get(Workspace, job.workspace_id)
                    if workspace is not None:
                        if job.type in NON_FATAL_JOB_TYPES:
                            workspace.updated_at = utcnow()
                            if job.type == "expand_node":
                                message = f"Could not expand branch: {str(exc)[:500]}"
                            elif job.type == "add_document":
                                message = f"Could not add document: {str(exc)[:500]}"
                            elif job.type == "delete_document":
                                message = f"Could not remove document: {str(exc)[:500]}"
                            elif job.type == "recap":
                                message = f"Could not create recap: {str(exc)[:500]}"
                            else:
                                message = f"Job failed: {str(exc)[:500]}"
                            db.add(
                                WorkspaceEvent(
                                    workspace_id=workspace.id,
                                    type="info",
                                    message=message,
                                )
                            )
                        else:
                            workspace.status = "error"
                            workspace.error_message = str(exc)[:4000]
                            workspace.updated_at = utcnow()
            else:
                job.status = "queued"
                job.run_after = utcnow() + timedelta(seconds=_backoff_seconds(job.attempts))
            db.commit()
    finally:
        db.close()
