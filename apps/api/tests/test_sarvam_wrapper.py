from __future__ import annotations

import base64
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from sarvam_managed_agents import NotFoundError

from app.schemas.map import MapPatch
from app.services.sarvam import (
    SarvamService,
    SarvamServiceError,
    build_builder_spec,
    build_tutor_spec,
)


def test_agent_specs_match_plan():
    builder = build_builder_spec(
        "anveshan-builder-abc", kb_id="kb-1", web_search=False
    )
    assert builder.name == "anveshan-builder-abc"
    assert builder.model == "deepseekv4.1-flash-1214"
    assert builder.output_type is MapPatch
    assert builder.knowledge_bases == ("kb-1",)
    assert builder.builtin_tools == ()
    assert builder.model_settings.temperature == 0.2
    assert builder.model_settings.max_output_tokens == 4000
    assert builder.model_settings.reasoning.effort == "low"
    assert builder.limits.max_turns == 8
    assert builder.limits.max_tool_calls_per_turn == 8
    assert builder.limits.max_tokens_per_turn == 40000

    tutor = build_tutor_spec(
        "anveshan-tutor-abc", kb_id=None, web_search=True
    )
    assert tutor.model == "sarvam-105b"
    assert tutor.output_type is None
    assert tutor.knowledge_bases is None
    assert [tool.name for tool in tutor.builtin_tools] == ["web_search"]
    assert tutor.model_settings.temperature == 0.4
    assert tutor.model_settings.max_output_tokens == 2000
    assert tutor.limits.max_turns == 6
    assert tutor.limits.max_tool_calls_per_turn == 6
    assert tutor.limits.max_tokens_per_turn == 30000


class _FakeFiles:
    def __init__(self):
        self.markdown_calls = []
        self.delete_calls = []
        self.delete_error = None
        self.parsed_url = "https://signed.example/parsed.md"

    def markdown(self, collection_id, file_id):
        self.markdown_calls.append((collection_id, file_id))
        return SimpleNamespace(url=self.parsed_url)

    def delete(self, collection_id, file_id):
        self.delete_calls.append((collection_id, file_id))
        if self.delete_error is not None:
            raise self.delete_error


class _FakeCitations:
    def __init__(self):
        self.get_calls = []
        self.resolve_calls = []

    def get(self, doc_id, **kwargs):
        self.get_calls.append((doc_id, kwargs))
        return SimpleNamespace(
            doc_id=doc_id,
            parsed_url="https://signed.example/citation.md",
            parsed_content_type="text/markdown",
            render_url="https://render.example/1",
        )

    def resolve(self, **kwargs):
        self.resolve_calls.append(kwargs)
        return SimpleNamespace(
            parsed_url="https://signed.example/chunk.md",
            parsed_content_type="text/markdown",
            render_url="https://render.example/chunk",
            okf_path=kwargs["path"],
        )


class _FakeKB:
    def __init__(self):
        self.created = []
        self.deleted = []
        self.files = _FakeFiles()
        self.citations = _FakeCitations()
        self.search_calls = []

    def create(self, *, name, description=None):
        self.created.append((name, description))
        return SimpleNamespace(id="kb-fake")

    def delete(self, kb_id):
        self.deleted.append(kb_id)

    def search(self, **kwargs):
        self.search_calls.append(kwargs)
        return SimpleNamespace(data=[{"docId": "doc-1", "content": "hit"}])


class _FakeAgents:
    def __init__(self):
        self.applied = []
        self.deleted = []
        self.sessions = _FakeSessions()

    def apply(self, spec, *, publish_bindings=False):
        self.applied.append((spec, publish_bindings))
        return SimpleNamespace(agent_id="agent-fake", version=1, action="created")

    def delete(self, agent_id):
        self.deleted.append(agent_id)

    def get(self, agent_id):
        return SimpleNamespace(id=agent_id, live_version=2)


class _FakeStream:
    def __init__(self, events):
        self._events = events
        self.response_id = "resp-1"
        self.last_event_id = "evt-1"

    def __iter__(self):
        return iter(self._events)


class _FakeTurns:
    def __init__(self):
        self.events = []
        self.stream_inputs = []
        self.get_calls = []
        self.turn = SimpleNamespace(
            structured_output=None,
            output_citations=None,
            output_errors=None,
            output_skipped=None,
            output_note=None,
        )

    @contextmanager
    def stream(self, *, input):
        self.stream_inputs.append(input)
        yield _FakeStream(self.events)

    def get(self, response_id):
        self.get_calls.append(response_id)
        return self.turn


class _FakeSessions:
    def __init__(self):
        self.created = []
        self.deleted = []
        self.turns = _FakeTurns()
        self.session = SimpleNamespace(turns=self.turns)

    def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id="session-fake")

    def delete(self, session_id):
        self.deleted.append(session_id)

    def get(self, session_id):
        return self.session


class _FakeManagedClient:
    def __init__(self):
        self.knowledge_bases = _FakeKB()
        self.agents = _FakeAgents()


class _FakeAIClient:
    def __init__(self):
        self.speech_to_text = SimpleNamespace(transcribe=self._transcribe)
        self.text_to_speech = SimpleNamespace(convert=self._convert)
        self.transcribe_kwargs = None
        self.convert_kwargs = None

    def _transcribe(self, **kwargs):
        self.transcribe_kwargs = kwargs
        return SimpleNamespace(transcript="hello", language_code="en-IN")

    def _convert(self, **kwargs):
        self.convert_kwargs = kwargs
        return SimpleNamespace(audios=[base64.b64encode(b"RIFFfake").decode()])


def test_sarvam_service_delegates_to_clients():
    managed = _FakeManagedClient()
    ai = _FakeAIClient()
    service = SarvamService(
        "test-key", managed_client=managed, ai_client=ai
    )

    assert service.create_knowledge_base("kb", "desc") == "kb-fake"
    assert managed.knowledge_bases.created == [("kb", "desc")]
    service.delete_knowledge_base("kb-fake")
    assert managed.knowledge_bases.deleted == ["kb-fake"]
    service.delete_document("kb-fake", "file-fake")
    assert managed.knowledge_bases.files.delete_calls == [("kb-fake", "file-fake")]
    managed.knowledge_bases.files.delete_error = NotFoundError("already gone")
    service.delete_document("kb-fake", "file-fake")
    managed.knowledge_bases.files.delete_error = RuntimeError("boom")
    with pytest.raises(RuntimeError, match="boom"):
        service.delete_document("kb-fake", "file-fake")
    managed.knowledge_bases.files.delete_error = None

    spec = build_tutor_spec("anveshan-tutor-x", kb_id=None, web_search=False)
    result = service.apply_agent(spec, publish_bindings=True)
    assert result.agent_id == "agent-fake"
    assert managed.agents.applied == [(spec, True)]
    service.delete_agent("agent-fake")
    assert managed.agents.deleted == ["agent-fake"]
    assert service.get_agent_live_version("agent-fake") == 2

    session_id = service.create_tutor_session(
        agent_id="agent-fake",
        title="Title",
        end_user_id="user-1",
        metadata={"workspace_id": "ws-1", "role": "tutor"},
        idempotency_key="key-1",
    )
    assert session_id == "session-fake"
    assert managed.agents.sessions.created[0]["agent_id"] == "agent-fake"
    assert managed.agents.sessions.created[0]["end_user_id"] == "user-1"
    assert managed.agents.sessions.created[0]["idempotency_key"] == "key-1"
    service.delete_session("session-fake")
    assert managed.agents.sessions.deleted == ["session-fake"]

    response = service.transcribe(b"audio", filename="a.webm", content_type="audio/webm")
    assert response.transcript == "hello"
    assert ai.transcribe_kwargs["model"] == "saaras:v4"
    assert ai.transcribe_kwargs["mode"] == "transcribe"

    audio = service.speak("hello", "en-IN", "aparna_en_edtech")
    assert audio == b"RIFFfake"
    assert ai.convert_kwargs["model"] == "bulbul:v4-flash"
    assert ai.convert_kwargs["speaker"] == "aparna_en_edtech"


def test_sarvam_service_creates_builder_session_and_fetches_parsed_markdown(
    monkeypatch,
):
    managed = _FakeManagedClient()
    service = SarvamService("test-key", managed_client=managed)

    session_id = service.create_builder_session(
        agent_id="agent-fake",
        title="Initial map",
        end_user_id="user-1",
        metadata={"workspace_id": "ws-1", "role": "builder"},
        idempotency_key="key-builder",
    )
    assert session_id == "session-fake"
    assert managed.agents.sessions.created[0]["metadata"] == {
        "workspace_id": "ws-1",
        "role": "builder",
    }

    class _Response:
        text = "# Parsed\n\nFirst sentence."

        def raise_for_status(self):
            return None

    fetched_urls = []

    def fake_get(url, **kwargs):
        fetched_urls.append((url, kwargs))
        return _Response()

    monkeypatch.setattr("app.services.sarvam.httpx.get", fake_get)
    markdown = service.get_parsed_markdown("kb-fake", "file-fake")
    assert markdown == "# Parsed\n\nFirst sentence."
    assert managed.knowledge_bases.files.markdown_calls == [("kb-fake", "file-fake")]
    assert fetched_urls[0][0] == "https://signed.example/parsed.md"
    assert fetched_urls[0][1]["follow_redirects"] is True

    managed.knowledge_bases.files.parsed_url = None
    with pytest.raises(SarvamServiceError, match="no URL"):
        service.get_parsed_markdown("kb-fake", "file-fake")


def test_sarvam_service_resolves_citations_and_searches_kb(monkeypatch):
    managed = _FakeManagedClient()
    service = SarvamService("test-key", managed_client=managed)

    citation = service.get_citation("doc-1", anchor="p1")
    assert citation.doc_id == "doc-1"
    assert managed.knowledge_bases.citations.get_calls == [
        ("doc-1", {"anchor": "p1", "timeout": 30.0})
    ]

    resolved = service.resolve_citation(
        collection_id="kb-fake", path="notes.txt/content.md", anchor="p1"
    )
    assert resolved.okf_path == "notes.txt/content.md"
    assert managed.knowledge_bases.citations.resolve_calls == [
        {
            "collection_id": "kb-fake",
            "path": "notes.txt/content.md",
            "anchor": "p1",
            "timeout": 30.0,
        }
    ]

    results = service.search_knowledge_base(
        query="what is it",
        collection_ids=["kb-fake"],
        file_id="file-1",
        size=5,
    )
    assert results.data[0]["content"] == "hit"
    assert managed.knowledge_bases.search_calls == [
        {
            "query": "what is it",
            "collection_ids": ["kb-fake"],
            "file_id": "file-1",
            "size": 5,
            "timeout": 30.0,
        }
    ]

    class _Response:
        text = "Chunk text."

        def raise_for_status(self):
            return None

    fetched = []

    def fake_get(url, **kwargs):
        fetched.append((url, kwargs))
        return _Response()

    monkeypatch.setattr("app.services.sarvam.httpx.get", fake_get)
    assert service.fetch_text_url("https://signed.example/chunk.md") == "Chunk text."
    assert fetched[0][0] == "https://signed.example/chunk.md"
    assert fetched[0][1]["follow_redirects"] is True


def test_run_structured_turn_collects_citations_from_events_and_turn():
    managed = _FakeManagedClient()
    service = SarvamService("test-key", managed_client=managed)
    turns = managed.agents.sessions.turns
    turns.events = [
        {
            "type": "data-citations",
            "data": {
                "citations": [
                    {"cite_id": "c1", "type": "kb", "label": "notes.txt"}
                ]
            },
        },
        {
            "type": "data-output",
            "data": {
                "output": {"action": "initial"},
                "citations": [
                    {
                        "cite_id": "c2",
                        "type": "web",
                        "url": "https://example.com",
                        "title": "Example",
                    }
                ],
            },
        },
        {"type": "text-delta", "delta": "hello"},
        {"type": "text-delta", "delta": " world"},
    ]
    turns.turn = SimpleNamespace(
        structured_output={"action": "initial", "root": {"title": "T"}},
        output_citations=[
            {"cite_id": "c3", "type": "kb", "label": "other.txt"},
            {"cite_id": "c1", "type": "kb", "label": "notes.txt"},
        ],
        output_errors=None,
        output_skipped=None,
        output_note=None,
    )

    result = service.run_structured_turn("session-fake", "build the map")
    assert result.structured_output == {
        "action": "initial",
        "root": {"title": "T"},
    }
    assert [citation["cite_id"] for citation in result.citations] == [
        "c1",
        "c2",
        "c3",
    ]
    assert result.text == "hello world"
    assert result.response_id == "resp-1"
    assert turns.stream_inputs == ["build the map"]
    assert turns.get_calls == ["resp-1"]
    assert result.output_errors is None
    assert result.output_skipped is None


def test_run_structured_turn_reports_output_errors_and_skipped():
    managed = _FakeManagedClient()
    service = SarvamService("test-key", managed_client=managed)
    turns = managed.agents.sessions.turns
    turns.events = [
        {
            "type": "data-output-error",
            "data": {"errors": ["bad field"], "rawText": "{}"},
        }
    ]
    result = service.run_structured_turn("session-fake", "prompt")
    assert result.structured_output is None
    assert result.output_errors == ["bad field"]

    turns.events = [
        {
            "type": "data-output",
            "data": {"output": None, "skipped": "limit"},
        },
        {
            "type": "data-turn-limit",
            "data": {"kind": "tokens", "limit": "max_tokens_per_turn", "value": 40000},
        },
    ]
    result = service.run_structured_turn("session-fake", "prompt")
    assert result.structured_output is None
    assert result.output_skipped == "limit"
    assert result.turn_limit == {
        "kind": "tokens",
        "limit": "max_tokens_per_turn",
        "value": 40000,
    }
