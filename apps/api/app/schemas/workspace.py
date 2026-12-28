from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class WorkspaceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    title: str
    description: str | None
    mode: str
    status: str
    language_code: str
    tts_speaker: str | None
    kb_id: str | None
    builder_agent_id: str | None
    tutor_agent_id: str | None
    builder_version: int | None
    tutor_version: int | None
    session_epoch: int
    graph_version: int
    error_message: str | None
    created_at: datetime
    updated_at: datetime
    node_count: int = 0


class WorkspaceUpdate(BaseModel):
    title: str | None = None
    language_code: str | None = None
    tts_speaker: str | None = None


class WorkspaceCreateResponse(BaseModel):
    workspace_id: uuid.UUID
    job_id: uuid.UUID


class DocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    filename: str
    mime_type: str
    size_bytes: int
    sha256: str
    storage_key: str
    sarvam_file_id: str | None
    status: str
    parsed_outline: Any | None
    error_message: str | None
    created_at: datetime
    updated_at: datetime


class NodeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    parent_id: uuid.UUID | None
    title: str
    title_normalized: str
    hook: str
    summary: str | None
    explanation: str | None
    key_points: list[str]
    suggested_questions: list[str]
    depth: int
    sort_order: int
    origin: str
    explored_at: datetime | None
    created_by_job_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class SourceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    node_id: uuid.UUID | None
    kind: str
    title: str
    url: str | None
    document_id: uuid.UUID | None
    location: str | None
    quote: str | None
    verified: bool
    created_at: datetime


class MessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    node_id: uuid.UUID | None
    role: str
    kind: str | None = None
    content: str
    citations: list[Any]
    created_at: datetime


class CitationResolutionRead(BaseModel):
    cite_id: str
    kind: str
    title: str
    location: str | None = None
    excerpt: str | None = None
    excerpt_format: str | None = None
    source_url: str | None = None
    render_url: str | None = None
    available: bool = True


class RecapRead(BaseModel):
    message_id: uuid.UUID
    content: str
    summary: str
    recall_questions: list[str] = Field(default_factory=list)
    created_at: datetime


class JobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID | None
    type: str
    status: str
    payload: dict[str, Any]
    result: dict[str, Any] | None
    error_message: str | None
    attempts: int
    max_attempts: int
    run_after: datetime
    locked_at: datetime | None
    created_at: datetime
    updated_at: datetime


class WorkspaceEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    type: str
    message: str
    created_at: datetime


class SarvamSessionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    role: str
    session_id: str
    agent_version: int | None
    status: str
    retired_reason: str | None
    seed_summary: str | None
    created_at: datetime
    retired_at: datetime | None


class WorkspaceSnapshot(BaseModel):
    workspace: WorkspaceRead
    documents: list[DocumentRead] = Field(default_factory=list)
    nodes: list[NodeRead] = Field(default_factory=list)
    sources: list[SourceRead] = Field(default_factory=list)
    messages: list[MessageRead] = Field(default_factory=list)
    active_job: JobRead | None = None
    last_job: JobRead | None = None
    notices: list[WorkspaceEventRead] = Field(default_factory=list)
    session: SarvamSessionRead | None = None
    recap: RecapRead | None = None


class ExpandRequest(BaseModel):
    node_id: uuid.UUID
    question: str | None = Field(default=None, max_length=2000)


class AskRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    node_id: uuid.UUID | None = None


class JobEnqueuedResponse(BaseModel):
    job_id: uuid.UUID


class AddDocumentResponse(BaseModel):
    job_id: uuid.UUID
    session_will_restart: bool
