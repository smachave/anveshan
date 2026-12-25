from __future__ import annotations


def test_transcribe_endpoint_returns_transcript(client, fake_sarvam):
    response = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"fake-webm", "audio/webm")},
        data={"language_code": "hi-IN"},
    )
    assert response.status_code == 200
    assert response.json() == {
        "transcript": "hello world",
        "language_code": "en-IN",
    }
    call = fake_sarvam.calls_of("transcribe")[0]
    assert call == {
        "size": len(b"fake-webm"),
        "filename": "clip.webm",
        "content_type": "audio/webm",
        "language_code": "hi-IN",
    }

    auto = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"fake-webm", "audio/webm")},
    )
    assert auto.status_code == 200
    assert fake_sarvam.calls_of("transcribe")[-1]["language_code"] == "unknown"


def test_transcribe_endpoint_validates_and_handles_upstream_errors(
    client, fake_sarvam, monkeypatch
):
    invalid_language = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"fake-webm", "audio/webm")},
        data={"language_code": "xx-XX"},
    )
    assert invalid_language.status_code == 400

    empty = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"", "audio/webm")},
    )
    assert empty.status_code == 400

    monkeypatch.setattr("app.routers.voice.MAX_AUDIO_BYTES", 4)
    too_large = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"12345", "audio/webm")},
    )
    assert too_large.status_code == 400
    assert "too large" in too_large.json()["detail"].lower()
    monkeypatch.setattr("app.routers.voice.MAX_AUDIO_BYTES", 10 * 1024 * 1024)

    fake_sarvam.fail_transcribe = RuntimeError("stt down")
    upstream = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"fake-webm", "audio/webm")},
    )
    assert upstream.status_code == 502


def test_speak_endpoint_returns_audio_bytes(client, fake_sarvam):
    response = client.post(
        "/api/voice/speak",
        json={
            "text": "**Hello** world",
            "language_code": "hi-IN",
            "speaker": "custom_speaker",
        },
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/wav")
    assert response.content == b"RIFFfake-wav"
    call = fake_sarvam.calls_of("speak")[0]
    assert call == {
        "text": "Hello world",
        "language_code": "hi-IN",
        "speaker": "custom_speaker",
    }


def test_speak_endpoint_uses_default_and_workspace_speakers(
    client, other_client, fake_sarvam
):
    default = client.post(
        "/api/voice/speak",
        json={"text": "Hello", "language_code": "hi-IN"},
    )
    assert default.status_code == 200
    assert fake_sarvam.calls_of("speak")[-1]["speaker"] == "ishita_hi_edtech"

    created = client.post(
        "/api/workspaces",
        data={
            "mode": "web",
            "language_code": "hi-IN",
            "prompt": "Teach me photosynthesis",
        },
    ).json()
    workspace_id = created["workspace_id"]
    patched = client.patch(
        f"/api/workspaces/{workspace_id}",
        json={"tts_speaker": "workspace_speaker"},
    )
    assert patched.status_code == 200

    with_workspace = client.post(
        "/api/voice/speak",
        json={
            "text": "Hello",
            "language_code": "hi-IN",
            "workspace_id": workspace_id,
        },
    )
    assert with_workspace.status_code == 200
    assert fake_sarvam.calls_of("speak")[-1]["speaker"] == "workspace_speaker"

    other = other_client.post(
        "/api/voice/speak",
        json={
            "text": "Hello",
            "language_code": "hi-IN",
            "workspace_id": workspace_id,
        },
    )
    assert other.status_code == 404


def test_speak_endpoint_strips_markdown_and_limits_text(client, fake_sarvam):
    markdown = (
        "# Heading\n\n"
        "**Bold** [link](https://example.com) `code` [cite:abc]\n"
        "- item one\n"
        "> quoted"
    )
    response = client.post(
        "/api/voice/speak",
        json={"text": markdown, "language_code": "en-IN"},
    )
    assert response.status_code == 200
    spoken = fake_sarvam.calls_of("speak")[-1]["text"]
    for forbidden in ("#", "**", "https://", "[cite:", "`", "- item", ">"):
        assert forbidden not in spoken
    for expected in ("Heading", "Bold", "link", "code", "item one", "quoted"):
        assert expected in spoken

    long_response = client.post(
        "/api/voice/speak",
        json={"text": "a" * 2000, "language_code": "en-IN"},
    )
    assert long_response.status_code == 200
    assert len(fake_sarvam.calls_of("speak")[-1]["text"]) == 1500


def test_speak_endpoint_validates_and_handles_upstream_errors(client, fake_sarvam):
    unsupported = client.post(
        "/api/voice/speak",
        json={"text": "Hello", "language_code": "xx-XX"},
    )
    assert unsupported.status_code == 400

    empty = client.post(
        "/api/voice/speak",
        json={"text": "**  **", "language_code": "en-IN"},
    )
    assert empty.status_code == 400

    fake_sarvam.fail_speak = RuntimeError("tts down")
    upstream = client.post(
        "/api/voice/speak",
        json={"text": "Hello", "language_code": "en-IN"},
    )
    assert upstream.status_code == 502
