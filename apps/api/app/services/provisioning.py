from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Document,
    Job,
    User,
    Workspace,
    WorkspaceEvent,
    utcnow,
)
from app.services.documents import discard_staged_file, maybe_fetch_outline
from app.services.jobs import UnrecoverableJobError
from app.services.map_builder import generate_initial_map
from app.services.sarvam import (
    SarvamService,
    build_builder_spec,
    build_tutor_spec,
)
from app.services.storage import Storage
from app.services.tutor import create_tutor_session, get_active_tutor_session

logger = logging.getLogger(__name__)


def _short_id(workspace_id: uuid.UUID) -> str:
    return str(workspace_id).replace("-", "")[:8]


def _add_event(db: Session, workspace_id: uuid.UUID, event_type: str, message: str) -> None:
    db.add(WorkspaceEvent(workspace_id=workspace_id, type=event_type, message=message))


def _ensure_agent(
    db: Session,
    workspace: Workspace,
    *,
    role: str,
    sarvam: SarvamService,
    spec_factory: Any,
    publish_bindings: bool,
) -> tuple[str, int | None]:
    agent_id_attr = f"{role}_agent_id"
    version_attr = f"{role}_version"
    existing_id = getattr(workspace, agent_id_attr)
    existing_version = getattr(workspace, version_attr)
    if existing_id:
        if existing_version is None:
            version = sarvam.get_agent_live_version(existing_id)
            setattr(workspace, version_attr, version)
            workspace.updated_at = utcnow()
            db.commit()
        return existing_id, getattr(workspace, version_attr)

    spec = spec_factory()
    result = sarvam.apply_agent(spec, publish_bindings=publish_bindings)
    setattr(workspace, agent_id_attr, result.agent_id)
    setattr(workspace, version_attr, result.version)
    workspace.updated_at = utcnow()
    db.commit()
    logger.info(
        "Provisioned %s agent %s (version %s, action %s) for workspace %s",
        role,
        result.agent_id,
        result.version,
        getattr(result, "action", "unknown"),
        workspace.id,
    )
    return result.agent_id, result.version


def bootstrap_workspace(
    db: Session,
    job: Job,
    sarvam: SarvamService,
    storage: Storage,
) -> dict[str, Any]:
    """Provision KB, builder agent, tutor agent, and tutor session for a workspace."""
    if job.workspace_id is None:
        raise UnrecoverableJobError("bootstrap_workspace job has no workspace_id")
    workspace = db.get(Workspace, job.workspace_id)
    if workspace is None:
        raise UnrecoverableJobError("Workspace not found")

    settings = get_settings()
    workspace.status = "provisioning"
    workspace.error_message = None
    workspace.updated_at = utcnow()
    db.commit()

    short_id = _short_id(workspace.id)

    # 1. Knowledge base + document upload for document/hybrid workspaces.
    if workspace.mode in ("document", "hybrid"):
        if not workspace.kb_id:
            kb_id = sarvam.create_knowledge_base(
                name=f"anveshan-kb-{short_id}",
                description=f"Knowledge base for {workspace.title}",
            )
            workspace.kb_id = kb_id
            workspace.updated_at = utcnow()
            db.commit()

        documents = list(
            db.scalars(
                select(Document)
                .where(Document.workspace_id == workspace.id)
                .order_by(Document.created_at)
            ).all()
        )
        if not documents:
            raise UnrecoverableJobError("Document workspace has no document to upload")

        for document in documents:
            if document.sarvam_file_id and document.status == "ready":
                maybe_fetch_outline(db, workspace, document, sarvam)
                discard_staged_file(storage, document)
                continue
            try:
                data = storage.read(document.storage_key)
            except Exception as exc:  # noqa: BLE001
                document.status = "failed"
                document.error_message = f"Could not read stored file: {exc}"[:2000]
                document.updated_at = utcnow()
                db.commit()
                raise UnrecoverableJobError(
                    f"Could not read stored file for {document.filename}"
                ) from exc

            document.status = "processing"
            document.error_message = None
            document.updated_at = utcnow()
            db.commit()

            try:
                info = sarvam.upload_document(
                    workspace.kb_id,
                    document.filename,
                    data,
                    mime_type=document.mime_type,
                )
            except Exception as exc:  # noqa: BLE001
                document.status = "failed"
                document.error_message = str(exc)[:2000]
                document.updated_at = utcnow()
                db.commit()
                raise

            if info.status == "failed":
                document.status = "failed"
                document.error_message = (info.error or "Document processing failed")[:2000]
                document.updated_at = utcnow()
                db.commit()
                raise UnrecoverableJobError(
                    info.error or f"Document {document.filename} failed processing"
                )

            document.sarvam_file_id = info.id
            document.status = "ready"
            document.error_message = None
            document.updated_at = utcnow()
            _add_event(
                db,
                workspace.id,
                "source_added",
                f"Added {document.filename} to the knowledge base",
            )
            db.commit()
            maybe_fetch_outline(db, workspace, document, sarvam)
            discard_staged_file(storage, document)

    web_search = workspace.mode in ("web", "hybrid")
    kb_id = workspace.kb_id

    # 2. Builder agent.
    builder_id, builder_version = _ensure_agent(
        db,
        workspace,
        role="builder",
        sarvam=sarvam,
        spec_factory=lambda: build_builder_spec(
            f"anveshan-builder-{short_id}",
            kb_id=kb_id,
            web_search=web_search,
            model=settings.sarvam_builder_model,
        ),
        publish_bindings=bool(kb_id),
    )

    # 3. Tutor agent.
    tutor_id, tutor_version = _ensure_agent(
        db,
        workspace,
        role="tutor",
        sarvam=sarvam,
        spec_factory=lambda: build_tutor_spec(
            f"anveshan-tutor-{short_id}",
            kb_id=kb_id,
            web_search=web_search,
            model=settings.sarvam_tutor_model,
        ),
        publish_bindings=bool(kb_id),
    )

    # 4. Active tutor session.
    active_session = get_active_tutor_session(db, workspace)
    if active_session is None:
        user = db.get(User, workspace.user_id)
        if user is None:
            raise UnrecoverableJobError("Workspace owner not found")
        active_session = create_tutor_session(db, workspace, user, sarvam)

    # 5. Mark provisioned.
    workspace.status = "provisioned"
    workspace.error_message = None
    workspace.updated_at = utcnow()
    _add_event(db, workspace.id, "info", "Workspace provisioned")
    db.commit()

    # 6. Generate the initial map (root + 3-6 top-level branches).
    map_result = generate_initial_map(db, workspace, job, sarvam)
    _add_event(db, workspace.id, "info", "Initial map created")
    db.commit()

    return {
        "kb_id": workspace.kb_id,
        "builder_agent_id": builder_id,
        "builder_version": builder_version,
        "tutor_agent_id": tutor_id,
        "tutor_version": tutor_version,
        "tutor_session_id": active_session.session_id,
        **map_result,
    }
