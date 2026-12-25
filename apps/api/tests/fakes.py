from __future__ import annotations

from types import SimpleNamespace
from typing import Any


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
        self.fail_apply: Exception | None = None

    def create_knowledge_base(self, name: str, description: str | None = None) -> str:
        self.calls.append(("create_knowledge_base", {"name": name, "description": description}))
        self.kb_counter += 1
        return f"kb-{self.kb_counter}"

    def delete_knowledge_base(self, kb_id: str) -> None:
        self.calls.append(("delete_knowledge_base", {"kb_id": kb_id}))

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

    def create_tutor_session(
        self,
        *,
        agent_id: str,
        title: str,
        end_user_id: str,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> str:
        self.calls.append(
            (
                "create_tutor_session",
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

    def delete_session(self, session_id: str) -> None:
        self.calls.append(("delete_session", {"session_id": session_id}))

    def close(self) -> None:
        pass

    def calls_of(self, name: str) -> list[dict[str, Any]]:
        return [payload for call_name, payload in self.calls if call_name == name]
