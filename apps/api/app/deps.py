from __future__ import annotations

import uuid
from collections.abc import Generator

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import User, Workspace, utcnow
from app.services.sarvam import SarvamService
from app.services.storage import LocalStorage, Storage


def get_storage() -> Storage:
    settings = get_settings()
    return LocalStorage(settings.upload_dir)


def get_sarvam_service() -> SarvamService:
    settings = get_settings()
    return SarvamService(
        settings.sarvam_api_key,
        builder_model=settings.sarvam_builder_model,
        tutor_model=settings.sarvam_tutor_model,
    )


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
) -> User:
    raw_user_id = request.session.get("user_id")
    user: User | None = None
    if raw_user_id:
        try:
            user_id = uuid.UUID(str(raw_user_id))
        except (ValueError, TypeError):
            user_id = None
        if user_id is not None:
            user = db.get(User, user_id)
    if user is None:
        user = User()
        db.add(user)
        db.commit()
        db.refresh(user)
        request.session["user_id"] = str(user.id)
    else:
        user.last_seen_at = utcnow()
        db.commit()
    return user


def parse_uuid_or_404(value: str, label: str = "Workspace") -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"{label} not found"
        ) from exc


def get_owned_workspace(
    db: Session,
    user: User,
    workspace_id: str,
) -> Workspace:
    parsed = parse_uuid_or_404(workspace_id)
    workspace = db.get(Workspace, parsed)
    if workspace is None or workspace.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found"
        )
    return workspace
