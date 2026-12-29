from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Any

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
from app.services.jobs import UnrecoverableJobError
from app.services.map_builder import build_outline
from app.services.sarvam import (
    SarvamService,
    build_builder_spec,
    build_tutor_spec,
)
from app.services.storage import Storage
from app.services.tutor import (
    ensure_tutor_session,
    get_active_tutor_session,
    restart_tutor_session,
)

logger = logging.getLogger(__name__)

MAX_DOCUMENT_BYTES = 20 * 1024 * 1024  # 20 MB
ALLOWED_DOCUMENT_EXTENSIONS = {
    ".pdf",
    ".txt",
    ".md",
    ".markdown",
    ".docx",
    ".doc",
    ".pptx",
    ".epub",
    ".html",
    ".htm",
    ".rtf",
}


def validate_document_upload(
    filename: str,
    data: bytes,
    *,
    max_bytes: int | None = None,
) -> None:
    if not data:
        raise ValueError("Uploaded file is empty")
    limit = MAX_DOCUMENT_BYTES if max_bytes is None else max_bytes
    if len(data) > limit:
        limit_mb = limit / (1024 * 1024)
        raise ValueError(f"File is too large (max {limit_mb:g} MB)")
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_DOCUMENT_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_DOCUMENT_EXTENSIONS))
        raise ValueError(
            f"Unsupported file type: {suffix or 'unknown'}. Allowed types: {allowed}"
        )


def _short_id(workspace_id: uuid.UUID) -> str:
    return str(workspace_id).replace("-", "")[:8]


def _add_event(
    db: Session, workspace_id: uuid.UUID, event_type: str, message: str
) -> None:
    db.add(WorkspaceEvent(workspace_id=workspace_id, type=event_type, message=message))


def discard_staged_file(storage: Storage, document: Document) -> None:
    """Delete the temporary staged upload once Sarvam has the document."""
    if not document.storage_key:
        return
    try:
        storage.delete(document.storage_key)
    except Exception as exc:  # noqa: BLE001 - cleanup is best-effort
        logger.warning(
            "Failed to delete staged file %s for document %s: %s",
            document.storage_key,
            document.id,
            exc,
        )


def maybe_fetch_outline(
    db: Session,
    workspace: Workspace,
    document: Document,
    sarvam: SarvamService,
) -> None:
    """Fetch parsed markdown and store a compact outline; never fail the job."""
    if (
        document.parsed_outline is not None
        or not document.sarvam_file_id
        or not workspace.kb_id
    ):
        return
    try:
        markdown = sarvam.get_parsed_markdown(
            workspace.kb_id, document.sarvam_file_id
        )
        outline, truncated = build_outline(markdown)
        if outline:
            document.parsed_outline = {
                "text": outline,
                "char_count": len(outline),
                "truncated": truncated,
            }
            document.updated_at = utcnow()
            db.commit()
    except Exception as exc:  # noqa: BLE001 - outline is best-effort
        logger.warning(
            "Failed to fetch parsed outline for %s: %s", document.filename, exc
        )


def _upload_document_to_kb(
    db: Session,
    workspace: Workspace,
    document: Document,
    sarvam: SarvamService,
    storage: Storage,
) -> None:
    if document.sarvam_file_id and document.status == "ready":
        maybe_fetch_outline(db, workspace, document, sarvam)
        discard_staged_file(storage, document)
        return
    if not workspace.kb_id:
        raise UnrecoverableJobError("Workspace has no knowledge base")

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
    db.commit()
    maybe_fetch_outline(db, workspace, document, sarvam)
    discard_staged_file(storage, document)


def _apply_agents_with_kb(
    db: Session, workspace: Workspace, sarvam: SarvamService
) -> None:
    settings = get_settings()
    short_id = _short_id(workspace.id)
    web_search = workspace.mode in ("web", "hybrid")

    builder_result = sarvam.apply_agent(
        build_builder_spec(
            f"anveshan-builder-{short_id}",
            kb_id=workspace.kb_id,
            web_search=web_search,
            model=settings.sarvam_builder_model,
        ),
        publish_bindings=True,
    )
    workspace.builder_agent_id = builder_result.agent_id
    workspace.builder_version = builder_result.version
    workspace.updated_at = utcnow()
    db.commit()

    tutor_result = sarvam.apply_agent(
        build_tutor_spec(
            f"anveshan-tutor-{short_id}",
            kb_id=workspace.kb_id,
            web_search=web_search,
            model=settings.sarvam_tutor_model,
        ),
        publish_bindings=True,
    )
    workspace.tutor_agent_id = tutor_result.agent_id
    workspace.tutor_version = tutor_result.version
    workspace.updated_at = utcnow()
    db.commit()


def add_document(
    db: Session,
    job: Job,
    sarvam: SarvamService,
    storage: Storage,
) -> dict[str, Any]:
    """Upload a document to the workspace KB and restart the tutor if needed."""
    if job.workspace_id is None:
        raise UnrecoverableJobError("add_document job has no workspace_id")
    workspace = db.get(Workspace, job.workspace_id)
    if workspace is None:
        raise UnrecoverableJobError("Workspace not found")

    payload = job.payload if isinstance(job.payload, dict) else {}
    try:
        document_id = uuid.UUID(str(payload.get("document_id")))
    except (TypeError, ValueError) as exc:
        raise UnrecoverableJobError(
            "add_document job has an invalid document_id"
        ) from exc

    document = db.get(Document, document_id)
    if document is None or document.workspace_id != workspace.id:
        raise UnrecoverableJobError("Document not found in workspace")

    if isinstance(job.result, dict) and job.result.get("document_id") == str(
        document.id
    ):
        return dict(job.result)

    if workspace.status != "ready":
        raise UnrecoverableJobError(
            f"Workspace must be ready to add documents (status: {workspace.status})"
        )

    user = db.get(User, workspace.user_id)
    if user is None:
        raise UnrecoverableJobError("Workspace owner not found")

    was_web = workspace.mode == "web"
    if not was_web and workspace.kb_id:
        # Existing KB: upload to the same KB. Phase 0 confirmed no agent
        # version change and no tutor session restart is needed.
        _upload_document_to_kb(db, workspace, document, sarvam, storage)
        _add_event(
            db,
            workspace.id,
            "source_added",
            f"Added {document.filename} to the knowledge base",
        )
        workspace.updated_at = utcnow()
        db.commit()
        # Recover from a partial earlier failure where the active session was lost.
        if get_active_tutor_session(db, workspace) is None:
            ensure_tutor_session(db, workspace, user, sarvam)
        return {
            "document_id": str(document.id),
            "kb_id": workspace.kb_id,
            "mode": workspace.mode,
            "session_restarted": False,
            "sarvam_file_id": document.sarvam_file_id,
        }

    # Web-only workspace (or a workspace missing its KB): create/attach the KB,
    # switch to hybrid, and restart the tutor session with seeded context.
    if not workspace.kb_id:
        kb_id = sarvam.create_knowledge_base(
            name=f"anveshan-kb-{_short_id(workspace.id)}",
            description=f"Knowledge base for {workspace.title}",
        )
        workspace.kb_id = kb_id
        workspace.updated_at = utcnow()
        db.commit()

    _upload_document_to_kb(db, workspace, document, sarvam, storage)
    _apply_agents_with_kb(db, workspace, sarvam)
    _add_event(
        db,
        workspace.id,
        "source_added",
        f"Added {document.filename} to the knowledge base",
    )
    workspace.mode = "hybrid"
    workspace.updated_at = utcnow()
    db.commit()

    new_session = restart_tutor_session(
        db, workspace, user, sarvam, reason="source_added"
    )
    return {
        "document_id": str(document.id),
        "kb_id": workspace.kb_id,
        "mode": workspace.mode,
        "session_restarted": True,
        "sarvam_file_id": document.sarvam_file_id,
        "tutor_session_id": new_session.session_id,
    }


def delete_document(
    db: Session,
    job: Job,
    sarvam: SarvamService,
    storage: Storage,
) -> dict[str, Any]:
    """Remove a document from the workspace KB without rebuilding the map."""
    if job.workspace_id is None:
        raise UnrecoverableJobError("delete_document job has no workspace_id")
    workspace = db.get(Workspace, job.workspace_id)
    if workspace is None:
        raise UnrecoverableJobError("Workspace not found")

    payload = job.payload if isinstance(job.payload, dict) else {}
    try:
        document_id = uuid.UUID(str(payload.get("document_id")))
    except (TypeError, ValueError) as exc:
        raise UnrecoverableJobError(
            "delete_document job has an invalid document_id"
        ) from exc

    document = db.get(Document, document_id)
    if document is None:
        return {"document_id": str(document_id), "deleted": False}
    if document.workspace_id != workspace.id:
        raise UnrecoverableJobError("Document not found in workspace")

    if document.sarvam_file_id and workspace.kb_id:
        sarvam.delete_document(workspace.kb_id, document.sarvam_file_id)

    filename = document.filename
    storage_key = document.storage_key
    db.delete(document)
    _add_event(
        db,
        workspace.id,
        "source_deleted",
        f"Removed {filename} from the knowledge base",
    )
    workspace.updated_at = utcnow()
    db.commit()

    if storage_key:
        try:
            storage.delete(storage_key)
        except Exception as exc:  # noqa: BLE001 - cleanup is best-effort
            logger.warning(
                "Failed to delete stored file %s for document %s: %s",
                storage_key,
                document_id,
                exc,
            )
    return {"document_id": str(document_id), "deleted": True}
