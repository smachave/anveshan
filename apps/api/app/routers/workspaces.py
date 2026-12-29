from __future__ import annotations

import hashlib
import logging
import mimetypes
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.deps import get_current_user, get_owned_workspace, get_sarvam_service, get_storage
from app.languages import (
    DEFAULT_LANGUAGE_CODE,
    default_speaker_for,
    is_supported_language,
)
from app.models import (
    Document,
    Job,
    Message,
    Node,
    SarvamSession,
    Source,
    User,
    Workspace,
    WorkspaceEvent,
    utcnow,
)
from app.schemas.workspace import (
    AddDocumentResponse,
    AskRequest,
    CitationResolutionRead,
    DocumentRead,
    ExpandRequest,
    JobEnqueuedResponse,
    JobRead,
    MessageRead,
    NodeRead,
    RecapRead,
    SarvamSessionRead,
    SourceRead,
    WorkspaceCreateResponse,
    WorkspaceEventRead,
    WorkspaceRead,
    WorkspaceSnapshot,
    WorkspaceUpdate,
)
from app.services.citation_resolution import resolve_citation_excerpt
from app.services.documents import validate_document_upload
from app.services.jobs import enqueue_job
from app.services.recap import get_latest_recap, recap_read_from_message
from app.services.sarvam import SarvamService
from app.services.storage import Storage
from app.services.tutor import (
    build_tutor_prompt,
    ensure_tutor_session,
    load_ancestors,
    stream_tutor_response,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])

VALID_MODES = {"document", "web", "hybrid"}


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _safe_filename(filename: str) -> str:
    name = Path(filename).name.strip()
    return name or "document"


def _default_title(*, title: str | None, filename: str | None, prompt: str | None) -> str:
    if title and title.strip():
        return title.strip()[:300]
    if filename:
        stem = Path(filename).stem.strip()
        if stem:
            return stem[:300]
    if prompt and prompt.strip():
        return prompt.strip().splitlines()[0][:300]
    return "Untitled workspace"


def _active_job_for(db: Session, workspace_id: uuid.UUID) -> Job | None:
    return db.scalars(
        select(Job)
        .where(
            Job.workspace_id == workspace_id,
            Job.status.in_(("queued", "running")),
        )
        .order_by(Job.created_at.desc())
    ).first()


@router.post("", status_code=status.HTTP_202_ACCEPTED, response_model=WorkspaceCreateResponse)
def create_workspace(
    mode: str = Form(...),
    title: str | None = Form(None),
    prompt: str | None = Form(None),
    language_code: str = Form(DEFAULT_LANGUAGE_CODE),
    file: UploadFile | None = File(None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    storage: Storage = Depends(get_storage),
) -> WorkspaceCreateResponse:
    mode = (mode or "").strip().lower()
    if mode not in VALID_MODES:
        raise _bad_request("mode must be one of: document, web, hybrid")

    language_code = (language_code or DEFAULT_LANGUAGE_CODE).strip()
    if not is_supported_language(language_code):
        raise _bad_request(f"Unsupported language_code: {language_code}")

    prompt = prompt.strip() if prompt and prompt.strip() else None
    has_file = file is not None and bool(file.filename)
    if mode == "web":
        if has_file:
            raise _bad_request("Web workspaces do not accept a document")
        if not prompt:
            raise _bad_request("A prompt is required for web workspaces")
    elif mode == "document":
        if not has_file:
            raise _bad_request("A document file is required for document workspaces")
    else:  # hybrid
        if not has_file:
            raise _bad_request("A document file is required for hybrid workspaces")

    file_bytes: bytes | None = None
    safe_name: str | None = None
    mime_type: str | None = None
    if has_file and file is not None:
        safe_name = _safe_filename(file.filename or "document")
        file_bytes = file.file.read()
        try:
            validate_document_upload(
                safe_name,
                file_bytes,
                max_bytes=get_settings().effective_max_upload_bytes,
            )
        except ValueError as exc:
            raise _bad_request(str(exc)) from exc
        mime_type = (
            file.content_type
            or mimetypes.guess_type(safe_name)[0]
            or "application/octet-stream"
        )

    workspace_id = uuid.uuid4()
    document_id = uuid.uuid4() if file_bytes is not None else None
    storage_key: str | None = None
    stored = False

    try:
        if file_bytes is not None and safe_name is not None and document_id is not None:
            storage_key = (
                f"workspaces/{workspace_id}/documents/{document_id}/{safe_name}"
            )
            storage.save(storage_key, file_bytes)
            stored = True

        workspace = Workspace(
            id=workspace_id,
            user_id=user.id,
            title=_default_title(title=title, filename=safe_name, prompt=prompt),
            description=prompt,
            mode=mode,
            status="queued",
            language_code=language_code,
            tts_speaker=default_speaker_for(language_code),
        )
        db.add(workspace)
        db.flush()

        document: Document | None = None
        if file_bytes is not None and safe_name is not None and document_id is not None:
            document = Document(
                id=document_id,
                workspace_id=workspace.id,
                filename=safe_name,
                mime_type=mime_type or "application/octet-stream",
                size_bytes=len(file_bytes),
                sha256=hashlib.sha256(file_bytes).hexdigest(),
                storage_key=storage_key or "",
                status="uploaded",
            )
            db.add(document)
            db.flush()

        job = enqueue_job(
            db,
            job_type="bootstrap_workspace",
            workspace_id=workspace.id,
            payload={"document_id": str(document.id)} if document is not None else {},
        )
        db.commit()
        return WorkspaceCreateResponse(workspace_id=workspace.id, job_id=job.id)
    except HTTPException:
        db.rollback()
        if stored and storage_key:
            storage.delete(storage_key)
        raise
    except Exception:
        db.rollback()
        if stored and storage_key:
            storage.delete(storage_key)
        raise


@router.get("", response_model=list[WorkspaceRead])
def list_workspaces(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[WorkspaceRead]:
    workspaces = list(
        db.scalars(
            select(Workspace)
            .where(Workspace.user_id == user.id)
            .order_by(Workspace.updated_at.desc(), Workspace.created_at.desc())
        ).all()
    )
    if not workspaces:
        return []
    counts = dict(
        db.execute(
            select(Node.workspace_id, func.count(Node.id))
            .where(Node.workspace_id.in_([workspace.id for workspace in workspaces]))
            .group_by(Node.workspace_id)
        ).all()
    )
    return [
        WorkspaceRead.model_validate(workspace).model_copy(
            update={"node_count": int(counts.get(workspace.id, 0))}
        )
        for workspace in workspaces
    ]


@router.get("/{workspace_id}", response_model=WorkspaceSnapshot)
def get_workspace_snapshot(
    workspace_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> WorkspaceSnapshot:
    workspace = get_owned_workspace(db, user, workspace_id)

    documents = list(
        db.scalars(
            select(Document)
            .where(Document.workspace_id == workspace.id)
            .order_by(Document.created_at)
        ).all()
    )
    nodes = list(
        db.scalars(
            select(Node)
            .where(Node.workspace_id == workspace.id)
            .order_by(Node.depth, Node.sort_order, Node.created_at)
        ).all()
    )
    sources = list(
        db.scalars(
            select(Source)
            .where(Source.workspace_id == workspace.id)
            .order_by(Source.created_at)
        ).all()
    )
    messages = list(
        db.scalars(
            select(Message)
            .where(Message.workspace_id == workspace.id)
            .order_by(Message.created_at)
        ).all()
    )
    active_job = db.scalars(
        select(Job)
        .where(
            Job.workspace_id == workspace.id,
            Job.status.in_(("queued", "running")),
        )
        .order_by(Job.created_at.desc())
    ).first()
    last_job = db.scalars(
        select(Job)
        .where(Job.workspace_id == workspace.id)
        .order_by(Job.created_at.desc())
    ).first()
    notices = list(
        db.scalars(
            select(WorkspaceEvent)
            .where(WorkspaceEvent.workspace_id == workspace.id)
            .order_by(WorkspaceEvent.created_at.desc())
            .limit(50)
        ).all()
    )
    session = db.scalars(
        select(SarvamSession)
        .where(
            SarvamSession.workspace_id == workspace.id,
            SarvamSession.status == "active",
        )
        .order_by(SarvamSession.created_at.desc())
    ).first()
    recap_message = get_latest_recap(db, workspace)

    return WorkspaceSnapshot(
        workspace=WorkspaceRead.model_validate(workspace).model_copy(
            update={"node_count": len(nodes)}
        ),
        documents=[DocumentRead.model_validate(d) for d in documents],
        nodes=[NodeRead.model_validate(n) for n in nodes],
        sources=[SourceRead.model_validate(s) for s in sources],
        messages=[MessageRead.model_validate(m) for m in messages],
        active_job=JobRead.model_validate(active_job) if active_job else None,
        last_job=JobRead.model_validate(last_job) if last_job else None,
        notices=[WorkspaceEventRead.model_validate(e) for e in notices],
        session=SarvamSessionRead.model_validate(session) if session else None,
        recap=(
            RecapRead(**recap_read_from_message(recap_message))
            if recap_message is not None
            else None
        ),
    )


@router.patch("/{workspace_id}", response_model=WorkspaceRead)
def update_workspace(
    workspace_id: str,
    body: WorkspaceUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> WorkspaceRead:
    workspace = get_owned_workspace(db, user, workspace_id)

    if body.title is not None:
        title = body.title.strip()
        if not title:
            raise _bad_request("title cannot be empty")
        workspace.title = title[:300]

    if body.language_code is not None:
        language_code = body.language_code.strip()
        if not is_supported_language(language_code):
            raise _bad_request(f"Unsupported language_code: {language_code}")
        workspace.language_code = language_code
        if body.tts_speaker is None:
            workspace.tts_speaker = default_speaker_for(language_code)

    if body.tts_speaker is not None:
        speaker = body.tts_speaker.strip()
        if not speaker:
            raise _bad_request("tts_speaker cannot be empty")
        workspace.tts_speaker = speaker[:100]

    workspace.updated_at = utcnow()
    db.commit()
    db.refresh(workspace)
    node_count = (
        db.scalar(
            select(func.count(Node.id)).where(Node.workspace_id == workspace.id)
        )
        or 0
    )
    return WorkspaceRead.model_validate(workspace).model_copy(
        update={"node_count": int(node_count)}
    )


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    sarvam: SarvamService = Depends(get_sarvam_service),
    storage: Storage = Depends(get_storage),
) -> Response:
    workspace = get_owned_workspace(db, user, workspace_id)
    active_job = _active_job_for(db, workspace.id)
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )

    sessions = list(
        db.scalars(
            select(SarvamSession).where(SarvamSession.workspace_id == workspace.id)
        ).all()
    )
    for session in sessions:
        try:
            sarvam.delete_session(session.session_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to delete Sarvam session %s: %s", session.session_id, exc)

    for agent_id in (workspace.builder_agent_id, workspace.tutor_agent_id):
        if not agent_id:
            continue
        try:
            sarvam.delete_agent(agent_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to delete Sarvam agent %s: %s", agent_id, exc)

    if workspace.kb_id:
        try:
            sarvam.delete_knowledge_base(workspace.kb_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to delete Sarvam KB %s: %s", workspace.kb_id, exc)

    documents = list(
        db.scalars(
            select(Document).where(Document.workspace_id == workspace.id)
        ).all()
    )
    for document in documents:
        try:
            storage.delete(document.storage_key)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to delete stored file %s: %s", document.storage_key, exc)

    db.delete(workspace)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{workspace_id}/retry",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=JobEnqueuedResponse,
)
def retry_workspace(
    workspace_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> JobEnqueuedResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    active_job = db.scalars(
        select(Job)
        .where(
            Job.workspace_id == workspace.id,
            Job.status.in_(("queued", "running")),
        )
        .order_by(Job.created_at.desc())
    ).first()
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )
    if workspace.status not in ("error", "provisioned"):
        raise _bad_request(
            "Only workspaces in error or provisioned state can be retried"
        )
    workspace.status = "queued"
    workspace.error_message = None
    workspace.updated_at = utcnow()
    job = enqueue_job(
        db,
        job_type="bootstrap_workspace",
        workspace_id=workspace.id,
        payload={},
    )
    db.commit()
    return JobEnqueuedResponse(job_id=job.id)


@router.post(
    "/{workspace_id}/documents",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=AddDocumentResponse,
)
def add_document(
    workspace_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    storage: Storage = Depends(get_storage),
) -> AddDocumentResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    if workspace.status != "ready":
        raise _bad_request("Workspace must be ready before adding documents")
    active_job = _active_job_for(db, workspace.id)
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )

    safe_name = _safe_filename(file.filename or "document")
    data = file.file.read()
    try:
        validate_document_upload(
            safe_name,
            data,
            max_bytes=get_settings().effective_max_upload_bytes,
        )
    except ValueError as exc:
        raise _bad_request(str(exc)) from exc
    mime_type = (
        file.content_type
        or mimetypes.guess_type(safe_name)[0]
        or "application/octet-stream"
    )

    document_id = uuid.uuid4()
    storage_key = f"workspaces/{workspace.id}/documents/{document_id}/{safe_name}"
    stored = False
    try:
        storage.save(storage_key, data)
        stored = True
        document = Document(
            id=document_id,
            workspace_id=workspace.id,
            filename=safe_name,
            mime_type=mime_type,
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            storage_key=storage_key,
            status="uploaded",
        )
        db.add(document)
        db.flush()
        session_will_restart = workspace.mode == "web" or not workspace.kb_id
        job = enqueue_job(
            db,
            job_type="add_document",
            workspace_id=workspace.id,
            payload={"document_id": str(document.id)},
        )
        db.commit()
        return AddDocumentResponse(
            job_id=job.id,
            session_will_restart=session_will_restart,
        )
    except HTTPException:
        db.rollback()
        if stored:
            storage.delete(storage_key)
        raise
    except IntegrityError:
        db.rollback()
        if stored:
            storage.delete(storage_key)
        active_job = _active_job_for(db, workspace.id)
        detail = "An active job is already running for this workspace"
        if active_job is not None:
            detail += f" ({active_job.id})"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=detail
        ) from None
    except Exception:
        db.rollback()
        if stored:
            storage.delete(storage_key)
        raise


@router.delete(
    "/{workspace_id}/documents/{document_id}",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=JobEnqueuedResponse,
)
def delete_document(
    workspace_id: str,
    document_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> JobEnqueuedResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    try:
        document_uuid = uuid.UUID(document_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found in workspace",
        ) from None
    document = db.get(Document, document_uuid)
    if document is None or document.workspace_id != workspace.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found in workspace",
        )
    if workspace.status != "ready":
        raise _bad_request("Workspace must be ready before removing documents")
    active_job = _active_job_for(db, workspace.id)
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )

    try:
        job = enqueue_job(
            db,
            job_type="delete_document",
            workspace_id=workspace.id,
            payload={"document_id": str(document.id)},
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        active_job = _active_job_for(db, workspace.id)
        detail = "An active job is already running for this workspace"
        if active_job is not None:
            detail += f" ({active_job.id})"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=detail
        ) from None
    return JobEnqueuedResponse(job_id=job.id)


@router.post(
    "/{workspace_id}/expand",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=JobEnqueuedResponse,
)
def expand_node(
    workspace_id: str,
    body: ExpandRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> JobEnqueuedResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    node = db.scalars(
        select(Node).where(
            Node.id == body.node_id,
            Node.workspace_id == workspace.id,
        )
    ).first()
    if node is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Node not found in workspace",
        )
    if workspace.status != "ready":
        raise _bad_request("Workspace must be ready before expanding nodes")

    active_job = db.scalars(
        select(Job)
        .where(
            Job.workspace_id == workspace.id,
            Job.status.in_(("queued", "running")),
        )
        .order_by(Job.created_at.desc())
    ).first()
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )

    question = body.question.strip() if body.question and body.question.strip() else None
    try:
        job = enqueue_job(
            db,
            job_type="expand_node",
            workspace_id=workspace.id,
            payload={"node_id": str(node.id), "question": question},
            max_attempts=2,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        active_job = db.scalars(
            select(Job)
            .where(
                Job.workspace_id == workspace.id,
                Job.status.in_(("queued", "running")),
            )
            .order_by(Job.created_at.desc())
        ).first()
        detail = "An active job is already running for this workspace"
        if active_job is not None:
            detail += f" ({active_job.id})"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=detail,
        ) from None
    return JobEnqueuedResponse(job_id=job.id)


@router.post(
    "/{workspace_id}/recap",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=JobEnqueuedResponse,
)
def recap_workspace_endpoint(
    workspace_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> JobEnqueuedResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    if workspace.status != "ready":
        raise _bad_request("Workspace must be ready before requesting a recap")
    active_job = _active_job_for(db, workspace.id)
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )
    explored_count = (
        db.scalar(
            select(func.count(Node.id)).where(
                Node.workspace_id == workspace.id,
                Node.explored_at.is_not(None),
            )
        )
        or 0
    )
    if explored_count == 0:
        raise _bad_request("Explore at least one branch before requesting a recap")

    try:
        job = enqueue_job(
            db,
            job_type="recap",
            workspace_id=workspace.id,
            payload={},
            max_attempts=2,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        active_job = _active_job_for(db, workspace.id)
        detail = "An active job is already running for this workspace"
        if active_job is not None:
            detail += f" ({active_job.id})"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=detail,
        ) from None
    return JobEnqueuedResponse(job_id=job.id)


@router.post("/{workspace_id}/ask")
def ask_workspace(
    workspace_id: str,
    body: AskRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    sarvam: SarvamService = Depends(get_sarvam_service),
) -> StreamingResponse:
    workspace = get_owned_workspace(db, user, workspace_id)
    if workspace.status != "ready":
        raise _bad_request("Workspace must be ready before asking questions")
    active_job = _active_job_for(db, workspace.id)
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"An active job is already running for this workspace ({active_job.id})",
        )

    message = body.message.strip()
    if not message:
        raise _bad_request("message cannot be empty")

    node: Node | None = None
    if body.node_id is not None:
        node = db.scalars(
            select(Node).where(
                Node.id == body.node_id,
                Node.workspace_id == workspace.id,
            )
        ).first()
        if node is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Node not found in workspace",
            )

    if not workspace.tutor_agent_id:
        raise _bad_request("Workspace has no tutor agent provisioned")

    session = ensure_tutor_session(db, workspace, user, sarvam)
    seed_summary: str | None = None
    if session.seed_summary:
        has_assistant_after = db.scalars(
            select(Message.id)
            .where(
                Message.workspace_id == workspace.id,
                Message.role == "assistant",
                Message.created_at >= session.created_at,
            )
            .limit(1)
        ).first()
        if has_assistant_after is None:
            seed_summary = session.seed_summary

    ancestors = load_ancestors(db, node) if node is not None else []
    nodes = list(
        db.scalars(
            select(Node)
            .where(Node.workspace_id == workspace.id)
            .order_by(Node.depth, Node.sort_order, Node.created_at)
        ).all()
    )
    documents = list(
        db.scalars(
            select(Document)
            .where(Document.workspace_id == workspace.id)
            .order_by(Document.created_at)
        ).all()
    )
    prompt = build_tutor_prompt(
        workspace,
        node,
        ancestors,
        message,
        nodes=nodes,
        documents=documents,
        seed_summary=seed_summary,
    )

    user_message = Message(
        workspace_id=workspace.id,
        node_id=node.id if node is not None else None,
        role="user",
        content=message,
        citations=[],
    )
    db.add(user_message)
    workspace.updated_at = utcnow()
    db.commit()
    db.refresh(user_message)

    bind = db.get_bind()
    workspace_id_value = workspace.id
    session_id = session.session_id
    node_id_value = node.id if node is not None else None
    return StreamingResponse(
        stream_tutor_response(
            bind=bind,
            workspace_id=workspace_id_value,
            session_id=session_id,
            prompt=prompt,
            node_id=node_id_value,
            sarvam=sarvam,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.get(
    "/{workspace_id}/messages/{message_id}/citations/{cite_id}",
    response_model=CitationResolutionRead,
)
def resolve_message_citation(
    workspace_id: str,
    message_id: str,
    cite_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    sarvam: SarvamService = Depends(get_sarvam_service),
) -> CitationResolutionRead:
    workspace = get_owned_workspace(db, user, workspace_id)
    try:
        message_uuid = uuid.UUID(message_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found in workspace",
        ) from None
    message = db.scalars(
        select(Message).where(
            Message.id == message_uuid,
            Message.workspace_id == workspace.id,
        )
    ).first()
    if message is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found in workspace",
        )
    citation = next(
        (
            item
            for item in (message.citations or [])
            if isinstance(item, dict) and str(item.get("cite_id") or "") == cite_id
        ),
        None,
    )
    if citation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Citation not found on message",
        )
    return resolve_citation_excerpt(db, workspace, message, citation, sarvam)
