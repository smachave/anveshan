from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user, get_owned_workspace, get_sarvam_service
from app.languages import default_speaker_for, is_supported_language
from app.models import User
from app.schemas.voice import SpeakRequest, TranscribeResponse
from app.services.sarvam import SarvamService
from app.services.voice import MAX_AUDIO_BYTES, MAX_TTS_CHARS, strip_markdown

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/voice", tags=["voice"])


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


@router.post("/transcribe", response_model=TranscribeResponse)
def transcribe_audio(
    audio: UploadFile = File(...),
    language_code: str | None = Form(None),
    user: User = Depends(get_current_user),
    sarvam: SarvamService = Depends(get_sarvam_service),
) -> TranscribeResponse:
    _ = user
    data = audio.file.read()
    if not data:
        raise _bad_request("Audio file is empty")
    if len(data) > MAX_AUDIO_BYTES:
        raise _bad_request(
            f"Audio file is too large (max {MAX_AUDIO_BYTES // (1024 * 1024)} MB)"
        )

    code = (language_code or "").strip()
    if code in ("", "auto", "unknown"):
        code = "unknown"
    elif not is_supported_language(code):
        raise _bad_request(f"Unsupported language_code: {code}")

    filename = audio.filename or "audio.webm"
    content_type = audio.content_type or "audio/webm"
    try:
        result = sarvam.transcribe(
            data,
            filename=filename,
            content_type=content_type,
            language_code=code,
        )
    except Exception as exc:  # noqa: BLE001 - upstream failure
        logger.warning("Speech transcription failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Speech transcription failed",
        ) from exc

    transcript = getattr(result, "transcript", None)
    detected = getattr(result, "language_code", None)
    if isinstance(result, dict):
        transcript = result.get("transcript", transcript)
        detected = result.get("language_code", detected)
    return TranscribeResponse(
        transcript=str(transcript or ""),
        language_code=(
            str(detected)
            if detected
            else (code if code != "unknown" else None)
        ),
    )


@router.post("/speak")
def speak_text(
    body: SpeakRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    sarvam: SarvamService = Depends(get_sarvam_service),
) -> Response:
    language_code = body.language_code.strip()
    if not is_supported_language(language_code):
        raise _bad_request(f"Unsupported language_code: {language_code}")

    speaker = (body.speaker or "").strip() or None
    if body.workspace_id is not None:
        workspace = get_owned_workspace(db, user, str(body.workspace_id))
        if speaker is None:
            speaker = workspace.tts_speaker or default_speaker_for(language_code)
    if speaker is None:
        speaker = default_speaker_for(language_code)

    cleaned = strip_markdown(body.text)
    if not cleaned:
        raise _bad_request("Text is empty after removing Markdown")
    cleaned = cleaned[:MAX_TTS_CHARS]

    try:
        audio = sarvam.speak(cleaned, language_code, speaker)
    except Exception as exc:  # noqa: BLE001 - upstream failure
        logger.warning("Speech synthesis failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Speech synthesis failed",
        ) from exc

    return Response(
        content=audio,
        media_type="audio/wav",
        headers={"Cache-Control": "no-store"},
    )
