from __future__ import annotations

import base64
from types import SimpleNamespace

from app.schemas.map import MapPatch
from app.services.sarvam import SarvamService, build_builder_spec, build_tutor_spec


def test_agent_specs_match_plan():
    builder = build_builder_spec(
        "anveshan-builder-abc", kb_id="kb-1", web_search=False
    )
    assert builder.name == "anveshan-builder-abc"
    assert builder.model == "deepseekv4.1-flash-1017"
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


class _FakeKB:
    def __init__(self):
        self.created = []
        self.deleted = []

    def create(self, *, name, description=None):
        self.created.append((name, description))
        return SimpleNamespace(id="kb-fake")

    def delete(self, kb_id):
        self.deleted.append(kb_id)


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


class _FakeSessions:
    def __init__(self):
        self.created = []
        self.deleted = []

    def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id="session-fake")

    def delete(self, session_id):
        self.deleted.append(session_id)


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
