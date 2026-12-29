from __future__ import annotations

import copy
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any

from app.services.sarvam import StructuredTurnResult

DEFAULT_INITIAL_PATCH: dict[str, Any] = {
    "action": "initial",
    "target_node_id": None,
    "root": {
        "title": "Test workspace",
        "overview": "An overview of the test workspace.",
    },
    "target_explanation": None,
    "target_summary": None,
    "key_points": [],
    "children": [
        {
            "title": "Branch One",
            "hook": "First branch hook",
            "suggested_questions": ["What is branch one?"],
            "source_refs": [
                {"ref": "notes.txt", "quote": None},
                {"ref": "https://example.com/context", "quote": None},
            ],
        },
        {
            "title": "Branch Two",
            "hook": "Second branch hook",
            "suggested_questions": [],
            "source_refs": [
                {"ref": "notes.txt", "quote": None},
                {"ref": "https://example.com/context", "quote": None},
            ],
        },
        {
            "title": "Branch Three",
            "hook": "Third branch hook",
            "suggested_questions": ["How does branch three work?"],
            "source_refs": [
                {"ref": "notes.txt", "quote": None},
                {"ref": "https://example.com/context", "quote": None},
            ],
        },
        {
            "title": "Branch Four",
            "hook": "Fourth branch hook",
            "suggested_questions": [],
            "source_refs": [
                {"ref": "notes.txt", "quote": None},
                {"ref": "https://example.com/context", "quote": None},
            ],
        },
    ],
    "suggested_questions": ["What should I learn first?"],
}


class _FakeTutorStream:
    def __init__(self, events: list[dict[str, Any]], response_id: str) -> None:
        self._events = events
        self.response_id = response_id
        self.last_event_id = "evt-1"

    def __iter__(self):
        return iter(self._events)


class FakeSarvamService:
    """In-memory stand-in for SarvamService used by provisioning tests."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.kb_counter = 0
        self.agent_counter = 0
        self.session_counter = 0
        self.file_counter = 0
        self.agents_by_name: dict[str, str] = {}
        self.fail_upload: Exception | None = None
        self.fail_delete_document: Exception | None = None
        self.fail_apply: Exception | None = None
        self.parsed_markdown: str = (
            "# Notes\n\nAnveshan test notes. Second sentence.\n\n"
            "## Details\n\nMore details here."
        )
        self.fail_parsed_markdown: Exception | None = None
        self.builder_output: Any = copy.deepcopy(DEFAULT_INITIAL_PATCH)
        self.builder_citations: list[dict[str, Any]] | None = None
        self.builder_output_errors: list[str] | None = None
        self.builder_output_skipped: str | None = None
        self.builder_turn_limit: dict[str, Any] | None = None
        self.fail_builder_turn: Exception | None = None
        self.tutor_events: list[dict[str, Any]] | None = None
        self.tutor_events_queue: list[list[dict[str, Any]]] = []
        self.fail_tutor_turn: Exception | None = None
        self.tutor_response_counter = 0
        self.transcribe_result: Any = SimpleNamespace(
            transcript="hello world", language_code="en-IN"
        )
        self.fail_transcribe: Exception | None = None
        self.speak_audio: bytes = b"RIFFfake-wav"
        self.fail_speak: Exception | None = None
        self.citation_get_result: Any = None
        self.fail_citation_get: Exception | None = None
        self.citation_resolve_result: Any = SimpleNamespace(
            parsed_url="https://signed.example/chunk.md",
            parsed_content_type="text/markdown",
            render_url="https://render.example/chunk",
            okf_path="notes.txt/content.md",
        )
        self.fail_citation_resolve: Exception | None = None
        self.search_results: Any = SimpleNamespace(data=[])
        self.fail_search: Exception | None = None
        self.parsed_text: str = "Verbatim excerpt from the document."
        self.fail_fetch_text: Exception | None = None

    def create_knowledge_base(self, name: str, description: str | None = None) -> str:
        self.calls.append(("create_knowledge_base", {"name": name, "description": description}))
        self.kb_counter += 1
        return f"kb-{self.kb_counter}"

    def delete_knowledge_base(self, kb_id: str) -> None:
        self.calls.append(("delete_knowledge_base", {"kb_id": kb_id}))

    def delete_document(self, kb_id: str, file_id: str) -> None:
        self.calls.append(
            ("delete_document", {"kb_id": kb_id, "file_id": file_id})
        )
        if self.fail_delete_document is not None:
            raise self.fail_delete_document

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
    ) -> Any:
        self.calls.append(
            (
                "upload_document",
                {
                    "kb_id": kb_id,
                    "filename": filename,
                    "size": len(data),
                    "mime_type": mime_type,
                },
            )
        )
        if self.fail_upload is not None:
            raise self.fail_upload
        self.file_counter += 1
        return SimpleNamespace(
            id=f"file-{self.file_counter}",
            knowledge_base_id=kb_id,
            filename=filename,
            status="ready",
            duplicate=False,
            error=None,
        )

    def get_parsed_markdown(self, kb_id: str, file_id: str) -> str:
        self.calls.append(
            ("get_parsed_markdown", {"kb_id": kb_id, "file_id": file_id})
        )
        if self.fail_parsed_markdown is not None:
            raise self.fail_parsed_markdown
        return self.parsed_markdown

    def fetch_text_url(self, url: str, *, timeout: float = 30.0) -> str:
        self.calls.append(("fetch_text_url", {"url": url, "timeout": timeout}))
        if self.fail_fetch_text is not None:
            raise self.fail_fetch_text
        return self.parsed_text

    def get_citation(self, doc_id: str, *, anchor: str | None = None) -> Any:
        self.calls.append(("get_citation", {"doc_id": doc_id, "anchor": anchor}))
        if self.fail_citation_get is not None:
            raise self.fail_citation_get
        return self.citation_get_result

    def resolve_citation(
        self,
        *,
        collection_id: str,
        path: str,
        anchor: str | None = None,
    ) -> Any:
        self.calls.append(
            (
                "resolve_citation",
                {
                    "collection_id": collection_id,
                    "path": path,
                    "anchor": anchor,
                },
            )
        )
        if self.fail_citation_resolve is not None:
            raise self.fail_citation_resolve
        return self.citation_resolve_result

    def search_knowledge_base(
        self,
        *,
        query: str,
        collection_ids: list[str],
        file_id: str | None = None,
        size: int = 5,
    ) -> Any:
        self.calls.append(
            (
                "search_knowledge_base",
                {
                    "query": query,
                    "collection_ids": collection_ids,
                    "file_id": file_id,
                    "size": size,
                },
            )
        )
        if self.fail_search is not None:
            raise self.fail_search
        return self.search_results

    def apply_agent(self, spec: Any, *, publish_bindings: bool = False) -> Any:
        self.calls.append(
            (
                "apply_agent",
                {
                    "name": spec.name,
                    "spec": spec,
                    "publish_bindings": publish_bindings,
                },
            )
        )
        if self.fail_apply is not None:
            raise self.fail_apply
        if spec.name in self.agents_by_name:
            return SimpleNamespace(
                agent_id=self.agents_by_name[spec.name],
                version=1,
                action="unchanged",
                published=(),
                attached=(),
                detached=(),
            )
        self.agent_counter += 1
        agent_id = f"agent-{self.agent_counter}"
        self.agents_by_name[spec.name] = agent_id
        return SimpleNamespace(
            agent_id=agent_id,
            version=1,
            action="created",
            published=(),
            attached=(),
            detached=(),
        )

    def delete_agent(self, agent_id: str) -> None:
        self.calls.append(("delete_agent", {"agent_id": agent_id}))

    def get_agent_live_version(self, agent_id: str) -> int | None:
        self.calls.append(("get_agent_live_version", {"agent_id": agent_id}))
        return 1

    def _create_session(
        self,
        call_name: str,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        self.calls.append(
            (
                call_name,
                {
                    "agent_id": agent_id,
                    "title": title,
                    "end_user_id": end_user_id,
                    "metadata": metadata,
                    "idempotency_key": idempotency_key,
                },
            )
        )
        self.session_counter += 1
        return f"session-{self.session_counter}"

    def create_tutor_session(
        self,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        return self._create_session(
            "create_tutor_session",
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
        return self._create_session(
            "create_builder_session",
            agent_id=agent_id,
            title=title,
            end_user_id=end_user_id,
            metadata=metadata,
            idempotency_key=idempotency_key,
        )

    def delete_session(self, session_id: str) -> None:
        self.calls.append(("delete_session", {"session_id": session_id}))

    def _default_citations(self, prompt: str) -> list[dict[str, Any]]:
        if "Mode: web" in prompt:
            return [
                {
                    "cite_id": "web-1",
                    "type": "web",
                    "url": "https://example.com/photosynthesis",
                    "title": "Photosynthesis",
                    "snippet": "Plants make food from sunlight.",
                }
            ]
        if "Mode: hybrid" in prompt:
            return [
                {
                    "cite_id": "kb-1",
                    "type": "kb",
                    "label": "notes.txt",
                    "page": 1,
                },
                {
                    "cite_id": "web-1",
                    "type": "web",
                    "url": "https://example.com/context",
                    "title": "Context",
                    "snippet": "Extra context.",
                },
            ]
        return [
            {
                "cite_id": "kb-1",
                "type": "kb",
                "label": "notes.txt",
                "page": 1,
            }
        ]

    def run_structured_turn(
        self, session_id: str, input_text: str
    ) -> StructuredTurnResult:
        self.calls.append(
            (
                "run_structured_turn",
                {"session_id": session_id, "input": input_text},
            )
        )
        if self.fail_builder_turn is not None:
            raise self.fail_builder_turn
        citations = (
            self.builder_citations
            if self.builder_citations is not None
            else self._default_citations(input_text)
        )
        return StructuredTurnResult(
            structured_output=copy.deepcopy(self.builder_output),
            citations=copy.deepcopy(citations),
            output_errors=(
                list(self.builder_output_errors)
                if self.builder_output_errors is not None
                else None
            ),
            output_skipped=self.builder_output_skipped,
            response_id="response-1",
            text="",
            turn_limit=(
                dict(self.builder_turn_limit)
                if self.builder_turn_limit is not None
                else None
            ),
        )

    def _default_tutor_events(self) -> list[dict[str, Any]]:
        return [
            {
                "type": "data-citations",
                "data": {
                    "citations": [
                        {
                            "cite_id": "kb-1",
                            "type": "kb",
                            "label": "notes.txt",
                            "page": 1,
                        }
                    ]
                },
            },
            {"type": "text-delta", "delta": "Hello "},
            {"type": "text-delta", "delta": "world"},
            {"type": "text-delta", "delta": "[cite:kb-1]"},
            {"type": "finish", "finishReason": "stop"},
        ]

    @contextmanager
    def stream_turn(self, session_id: str, input_text: str):
        self.calls.append(
            (
                "stream_turn",
                {"session_id": session_id, "input": input_text},
            )
        )
        if self.fail_tutor_turn is not None:
            raise self.fail_tutor_turn
        if self.tutor_events_queue:
            events = self.tutor_events_queue.pop(0)
        elif self.tutor_events is not None:
            events = self.tutor_events
        else:
            events = self._default_tutor_events()
        self.tutor_response_counter += 1
        yield _FakeTutorStream(
            copy.deepcopy(events),
            response_id=f"tutor-response-{self.tutor_response_counter}",
        )

    def transcribe(
        self,
        audio: bytes,
        *,
        filename: str = "audio.webm",
        content_type: str = "audio/webm",
        language_code: str = "unknown",
    ) -> Any:
        self.calls.append(
            (
                "transcribe",
                {
                    "size": len(audio),
                    "filename": filename,
                    "content_type": content_type,
                    "language_code": language_code,
                },
            )
        )
        if self.fail_transcribe is not None:
            raise self.fail_transcribe
        return self.transcribe_result

    def speak(self, text: str, language_code: str, speaker: str) -> bytes:
        self.calls.append(
            (
                "speak",
                {
                    "text": text,
                    "language_code": language_code,
                    "speaker": speaker,
                },
            )
        )
        if self.fail_speak is not None:
            raise self.fail_speak
        return self.speak_audio

    def close(self) -> None:
        pass

    def calls_of(self, name: str) -> list[dict[str, Any]]:
        return [payload for call_name, payload in self.calls if call_name == name]
