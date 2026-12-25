from __future__ import annotations

import base64
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from sarvam_managed_agents import (
    AgentSpec,
    DocumentInfo,
    Limits,
    ModelSettings,
    Reasoning,
    SarvamManagedAgents,
    WebSearchTool,
    upload_document,
)
from sarvamai import SarvamAI

from app.schemas.map import MapPatch

BUILDER_INSTRUCTIONS = """You are the Anveshan builder agent.

You build a step-by-step mind map for a learner. Return exactly one MapPatch JSON
object matching the output schema. Never return a deep tree: children are always
direct children only, and a ChildBranch has no children field.

For action="initial":
- target_node_id must be null.
- root must contain the root title and overview.
- target_explanation must be null.
- key_points must be [].
- children must contain 3 to 6 top-level branches.
- suggested_questions must contain 0 to 4 items.

For action="expand":
- target_node_id must equal the requested node ID.
- root must be null.
- target_explanation must explain the requested branch.
- key_points must contain 0 to 5 items.
- children must contain 0 to 5 direct children only.
- suggested_questions must contain 0 to 4 items.

Use the attached knowledge base when it is available. Ground claims in the sources
and put document filenames/titles or web URLs in source_refs. Keep hooks short and
specific. Write in the language requested by the user's message.
"""

TUTOR_INSTRUCTIONS = """You are the Anveshan tutor agent.

Answer the learner's questions clearly and concisely. Use the attached knowledge base
when it is available and cite the document filename or web URL you relied on. If the
answer is not in the sources, say so instead of inventing it. Write only in the
language requested by the user's message and do not add English meta commentary.
"""


def build_builder_spec(
    name: str,
    *,
    kb_id: str | None,
    web_search: bool,
    model: str = "deepseekv4.1-flash-1017",
) -> AgentSpec:
    tools = [WebSearchTool()] if web_search else []
    return AgentSpec(
        name=name,
        description="Anveshan builder agent",
        instructions=BUILDER_INSTRUCTIONS,
        model=model,
        model_settings=ModelSettings(
            temperature=0.2,
            max_output_tokens=4000,
            reasoning=Reasoning("low"),
        ),
        limits=Limits(
            max_turns=8,
            max_tool_calls_per_turn=8,
            max_tokens_per_turn=40000,
        ),
        tools=tools,
        output_type=MapPatch,
        knowledge_bases=[kb_id] if kb_id else None,
    )


def build_tutor_spec(
    name: str,
    *,
    kb_id: str | None,
    web_search: bool,
    model: str = "sarvam-105b",
) -> AgentSpec:
    tools = [WebSearchTool()] if web_search else []
    return AgentSpec(
        name=name,
        description="Anveshan tutor agent",
        instructions=TUTOR_INSTRUCTIONS,
        model=model,
        model_settings=ModelSettings(
            temperature=0.4,
            max_output_tokens=2000,
            reasoning=Reasoning("low"),
        ),
        limits=Limits(
            max_turns=6,
            max_tool_calls_per_turn=6,
            max_tokens_per_turn=30000,
        ),
        tools=tools,
        knowledge_bases=[kb_id] if kb_id else None,
    )


class SarvamService:
    """Thin wrapper around the Sarvam Managed Agents and SarvamAI SDKs.

    All Sarvam calls in the app go through this class so tests can mock it.
    """

    def __init__(
        self,
        api_key: str,
        *,
        builder_model: str = "deepseekv4.1-flash-1017",
        tutor_model: str = "sarvam-105b",
        managed_client: Any | None = None,
        ai_client: Any | None = None,
    ) -> None:
        self.api_key = api_key
        self.builder_model = builder_model
        self.tutor_model = tutor_model
        self._managed_client = managed_client
        self._ai_client = ai_client

    @property
    def client(self) -> Any:
        if self._managed_client is None:
            self._managed_client = SarvamManagedAgents(api_key=self.api_key)
        return self._managed_client

    @property
    def ai_client(self) -> Any:
        if self._ai_client is None:
            self._ai_client = SarvamAI(api_subscription_key=self.api_key, timeout=120)
        return self._ai_client

    # --- Knowledge bases -------------------------------------------------

    def create_knowledge_base(self, name: str, description: str | None = None) -> str:
        kb = self.client.knowledge_bases.create(name=name, description=description)
        return kb.id

    def delete_knowledge_base(self, kb_id: str) -> None:
        self.client.knowledge_bases.delete(kb_id)

    def upload_document(
        self,
        kb_id: str,
        filename: str,
        data: bytes,
        *,
        mime_type: str | None = None,
        wait: bool = True,
        timeout: float = 300.0,
        poll_seconds: float = 1.0,
    ) -> DocumentInfo:
        info = upload_document(
            kb_id,
            filename,
            data,
            mime_type=mime_type,
            wait=wait,
            timeout=timeout,
            poll_seconds=poll_seconds,
            client=self.client,
        )
        if info.status == "failed":
            raise SarvamServiceError(info.error or f"Document {filename} failed processing")
        return info

    # --- Agents ----------------------------------------------------------

    def apply_agent(self, spec: AgentSpec, *, publish_bindings: bool = False) -> Any:
        return self.client.agents.apply(spec, publish_bindings=publish_bindings)

    def delete_agent(self, agent_id: str) -> None:
        self.client.agents.delete(agent_id)

    def get_agent_live_version(self, agent_id: str) -> int | None:
        agent = self.client.agents.get(agent_id)
        return getattr(agent, "live_version", None)

    # --- Sessions and turns ---------------------------------------------

    def create_tutor_session(
        self,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        session = self.client.agents.sessions.create(
            agent_id=agent_id,
            title=title,
            end_user_id=end_user_id,
            metadata=metadata,
            idempotency_key=idempotency_key,
        )
        return session.id

    def delete_session(self, session_id: str) -> None:
        self.client.agents.sessions.delete(session_id)

    def get_session(self, session_id: str) -> Any:
        return self.client.agents.sessions.get(session_id)

    @contextmanager
    def stream_turn(self, session_id: str, input_text: str) -> Iterator[Any]:
        session = self.get_session(session_id)
        with session.turns.stream(input=input_text) as stream:
            yield stream

    def create_turn(self, session_id: str, input_text: str, *, wait: bool = True) -> Any:
        session = self.get_session(session_id)
        return session.turns.create(input=input_text, wait=wait)

    def get_turn(self, session_id: str, response_id: str) -> Any:
        session = self.get_session(session_id)
        return session.turns.get(response_id)

    # --- Voice -----------------------------------------------------------

    def transcribe(
        self,
        audio: bytes,
        *,
        filename: str = "audio.webm",
        content_type: str = "audio/webm",
        language_code: str = "unknown",
    ) -> Any:
        return self.ai_client.speech_to_text.transcribe(
            file=(filename, audio, content_type),
            model="saaras:v4",
            mode="transcribe",
            language_code=language_code,
        )

    def speak(self, text: str, language_code: str, speaker: str) -> bytes:
        response = self.ai_client.text_to_speech.convert(
            text=text,
            language_code=language_code,
            speaker=speaker,
            model="bulbul:v4-flash",
            output_audio_codec="wav",
            speech_sample_rate=22050,
        )
        audios = response.get("audios") if isinstance(response, dict) else getattr(response, "audios", None)
        if not audios:
            raise SarvamServiceError("TTS response contained no audio")
        return base64.b64decode(audios[0])

    def close(self) -> None:
        if self._managed_client is not None and hasattr(self._managed_client, "close"):
            self._managed_client.close()


class SarvamServiceError(RuntimeError):
    pass
