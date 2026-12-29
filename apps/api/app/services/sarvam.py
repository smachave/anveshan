from __future__ import annotations

import base64
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

import httpx
from sarvam_managed_agents import (
    AgentSpec,
    DocumentInfo,
    Limits,
    ModelSettings,
    NotFoundError,
    Reasoning,
    SarvamManagedAgents,
    WebSearchTool,
    upload_document,
)
from sarvamai import SarvamAI

from app.schemas.map import MapPatch
from app.services.citations import dedupe_citations

logger = logging.getLogger(__name__)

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
- Cite source-dependent claims inline in target_explanation, target_summary, and key_points with [cite:<ref>] markers, where <ref> is the exact document filename/title or web URL you used (the same values as source_refs).
- Place each marker immediately after the supported sentence or clause. Keep citations sparse, cite only claims that depend on a source, and never invent refs.
- Do not add a separate Sources list, and do not put [cite:...] markers in titles, hooks, or suggested_questions.

Use the attached knowledge base when it is available. Ground claims in the sources
and put document filenames/titles or web URLs in source_refs. Keep hooks short and
specific. Write in the language requested by the user's message.
"""

TUTOR_INSTRUCTIONS = """You are the Anveshan tutor agent.

Answer the learner's questions clearly and concisely. Use the attached knowledge base
when it is available. Cite only claims that depend on a source, using the [cite:<id>]
markers supplied by your sources, and place the marker immediately after the supported
sentence. Do not cite common knowledge and do not add a separate Sources list. If the
answer is not in the sources, say so instead of inventing it. Write only in the
language requested by the user's message and do not add English meta commentary.
"""


def build_builder_spec(
    name: str,
    *,
    kb_id: str | None,
    web_search: bool,
    model: str = "deepseekv4.1-flash-1214",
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


@dataclass
class StructuredTurnResult:
    """Structured-output turn result collected from stream events and turns.get()."""

    structured_output: Any | None
    citations: list[dict[str, Any]] = field(default_factory=list)
    output_errors: list[str] | None = None
    output_skipped: str | None = None
    output_note: str | None = None
    response_id: str | None = None
    text: str = ""
    turn_limit: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None


def _as_dict_list(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


class SarvamService:
    """Thin wrapper around the Sarvam Managed Agents and SarvamAI SDKs.

    All Sarvam calls in the app go through this class so tests can mock it.
    """

    def __init__(
        self,
        api_key: str,
        *,
        builder_model: str = "deepseekv4.1-flash-1214",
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

    def delete_document(self, kb_id: str, file_id: str) -> None:
        try:
            self.client.knowledge_bases.files.delete(kb_id, file_id)
        except NotFoundError:
            logger.info("KB file %s was already removed from %s", file_id, kb_id)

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

    def get_parsed_markdown(self, kb_id: str, file_id: str) -> str:
        """Fetch the parsed markdown for a KB file via its signed URL."""
        parsed = self.client.knowledge_bases.files.markdown(kb_id, file_id)
        url = getattr(parsed, "url", None)
        if url is None and isinstance(parsed, dict):
            url = parsed.get("url")
        if not isinstance(url, str) or not url:
            raise SarvamServiceError("Parsed markdown response contained no URL")
        return self.fetch_text_url(url, timeout=60.0)

    def fetch_text_url(self, url: str, *, timeout: float = 30.0) -> str:
        """Fetch text from a signed URL (parsed chunk or render URL)."""
        response = httpx.get(url, follow_redirects=True, timeout=timeout)
        response.raise_for_status()
        return response.text

    def get_citation(self, doc_id: str, *, anchor: str | None = None) -> Any:
        kwargs: dict[str, Any] = {"timeout": 30.0}
        if anchor:
            kwargs["anchor"] = anchor
        return self.client.knowledge_bases.citations.get(doc_id, **kwargs)

    def resolve_citation(
        self,
        *,
        collection_id: str,
        path: str,
        anchor: str | None = None,
    ) -> Any:
        kwargs: dict[str, Any] = {
            "collection_id": collection_id,
            "path": path,
            "timeout": 30.0,
        }
        if anchor:
            kwargs["anchor"] = anchor
        return self.client.knowledge_bases.citations.resolve(**kwargs)

    def search_knowledge_base(
        self,
        *,
        query: str,
        collection_ids: list[str],
        file_id: str | None = None,
        size: int = 5,
    ) -> Any:
        kwargs: dict[str, Any] = {
            "query": query,
            "collection_ids": collection_ids,
            "size": size,
            "timeout": 30.0,
        }
        if file_id:
            kwargs["file_id"] = file_id
        return self.client.knowledge_bases.search(**kwargs)

    # --- Agents ----------------------------------------------------------

    def apply_agent(self, spec: AgentSpec, *, publish_bindings: bool = False) -> Any:
        return self.client.agents.apply(spec, publish_bindings=publish_bindings)

    def delete_agent(self, agent_id: str) -> None:
        self.client.agents.delete(agent_id)

    def get_agent_live_version(self, agent_id: str) -> int | None:
        agent = self.client.agents.get(agent_id)
        return getattr(agent, "live_version", None)

    # --- Sessions and turns ---------------------------------------------

    def create_session(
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

    def create_tutor_session(
        self,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        return self.create_session(
            agent_id=agent_id,
            title=title,
            end_user_id=end_user_id,
            metadata=metadata,
            idempotency_key=idempotency_key,
        )

    def create_builder_session(
        self,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        return self.create_session(
            agent_id=agent_id,
            title=title,
            end_user_id=end_user_id,
            metadata=metadata,
            idempotency_key=idempotency_key,
        )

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

    def run_structured_turn(self, session_id: str, input_text: str) -> StructuredTurnResult:
        """Run a builder turn and collect structured output plus all citations.

        Citations are collected from ``data-citations`` events,
        ``data-output.data.citations``, and ``turns.get().output_citations``.
        """
        citations: list[dict[str, Any]] = []
        stream_output: Any | None = None
        stream_skipped: str | None = None
        stream_errors: list[str] | None = None
        stream_note: str | None = None
        turn_limit: dict[str, Any] | None = None
        text_parts: list[str] = []
        response_id: str | None = None

        with self.stream_turn(session_id, input_text) as stream:
            for event in stream:
                payload = dict(event) if not isinstance(event, dict) else event
                kind = payload.get("type")
                data = payload.get("data")
                if not isinstance(data, dict):
                    data = {}
                if kind == "data-citations":
                    citations.extend(_as_dict_list(data.get("citations")))
                elif kind == "data-output":
                    citations.extend(_as_dict_list(data.get("citations")))
                    if data.get("output") is not None:
                        stream_output = data.get("output")
                    if data.get("skipped"):
                        stream_skipped = str(data.get("skipped"))
                    if data.get("note"):
                        stream_note = str(data.get("note"))
                elif kind == "data-output-error":
                    errors = data.get("errors") or []
                    if isinstance(errors, str):
                        errors = [errors]
                    stream_errors = [str(error) for error in errors]
                    if data.get("note"):
                        stream_note = str(data.get("note"))
                elif kind == "data-turn-limit":
                    turn_limit = {
                        "kind": data.get("kind"),
                        "limit": data.get("limit"),
                        "value": data.get("value"),
                    }
                elif kind == "error":
                    stream_errors = [
                        str(
                            payload.get("errorText")
                            or payload.get("message")
                            or "Builder turn failed"
                        )
                    ]
                elif kind == "text-delta":
                    text_parts.append(str(payload.get("delta") or ""))
            response_id = getattr(stream, "response_id", None) or response_id

        turn: Any | None = None
        if response_id:
            try:
                turn = self.get_turn(session_id, response_id)
            except Exception as exc:  # noqa: BLE001 - stream data is still usable
                logger.warning(
                    "Could not read turn %s for session %s: %s",
                    response_id,
                    session_id,
                    exc,
                )

        structured_output = stream_output
        output_errors = stream_errors
        output_skipped = stream_skipped
        output_note = stream_note
        usage: dict[str, Any] | None = None

        if turn is not None:
            turn_output = getattr(turn, "structured_output", None)
            if turn_output is not None:
                structured_output = turn_output
            turn_citations = getattr(turn, "output_citations", None)
            if isinstance(turn_citations, list):
                citations.extend(_as_dict_list(turn_citations))
            turn_errors = getattr(turn, "output_errors", None)
            if turn_errors:
                if isinstance(turn_errors, list):
                    output_errors = [str(error) for error in turn_errors]
                else:
                    output_errors = [str(turn_errors)]
            turn_skipped = getattr(turn, "output_skipped", None)
            if turn_skipped:
                output_skipped = str(turn_skipped)
            turn_note = getattr(turn, "output_note", None)
            if turn_note:
                output_note = str(turn_note)
            turn_usage = getattr(turn, "usage", None)
            if turn_usage is not None:
                if isinstance(turn_usage, dict):
                    usage = dict(turn_usage)
                elif hasattr(turn_usage, "model_dump"):
                    usage = turn_usage.model_dump(mode="json")
                elif hasattr(turn_usage, "__dict__"):
                    usage = {
                        key: value
                        for key, value in vars(turn_usage).items()
                        if not key.startswith("_")
                    }

        return StructuredTurnResult(
            structured_output=structured_output,
            citations=dedupe_citations(citations),
            output_errors=output_errors,
            output_skipped=output_skipped,
            output_note=output_note,
            response_id=response_id,
            text="".join(text_parts),
            turn_limit=turn_limit,
            usage=usage,
        )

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
