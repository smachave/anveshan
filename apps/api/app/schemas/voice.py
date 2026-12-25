from __future__ import annotations

import uuid

from pydantic import BaseModel, Field


class TranscribeResponse(BaseModel):
    transcript: str
    language_code: str | None = None


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=10000)
    language_code: str
    speaker: str | None = Field(default=None, max_length=100)
    workspace_id: uuid.UUID | None = None
