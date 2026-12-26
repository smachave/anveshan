from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace

SCRIPT_PATH = Path(__file__).resolve().parents[1] / "scripts" / "wipe_data.py"


def _load_wipe_data():
    spec = importlib.util.spec_from_file_location("wipe_data", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


wipe_data = _load_wipe_data()


class _FakeSessions:
    def __init__(self, sessions):
        self._sessions = sessions

    def list(self, **kwargs):
        return iter(self._sessions)


class _FakeAgents:
    def __init__(self, agents, sessions):
        self._agents = agents
        self.sessions = _FakeSessions(sessions)

    def list(self):
        return iter(self._agents)


class _FakeKnowledgeBases:
    def __init__(self, knowledge_bases):
        self._knowledge_bases = knowledge_bases

    def list(self):
        return iter(self._knowledge_bases)


class _FakeClient:
    def __init__(self, agents, knowledge_bases, sessions):
        self.agents = _FakeAgents(agents, sessions)
        self.knowledge_bases = _FakeKnowledgeBases(knowledge_bases)


def _fake_service(agents, knowledge_bases, sessions):
    return SimpleNamespace(
        client=_FakeClient(agents, knowledge_bases, sessions)
    )


def test_plan_sarvam_scopes_to_anveshan_and_db_references():
    agents = [
        SimpleNamespace(id="a-prefix", name="anveshan-builder-1"),
        SimpleNamespace(id="a-db", name="custom-agent"),
        SimpleNamespace(id="a-other", name="unrelated"),
    ]
    knowledge_bases = [
        SimpleNamespace(id="kb-prefix", name="anveshan-kb-1"),
        SimpleNamespace(id="kb-db", name="custom-kb"),
        SimpleNamespace(id="kb-other", name="unrelated-kb"),
    ]
    sessions = [
        SimpleNamespace(
            id="s-agent",
            title="t1",
            target_agent_id="a-prefix",
            metadata={},
        ),
        SimpleNamespace(
            id="s-meta",
            title="t2",
            target_agent_id="a-other",
            metadata={"workspace_id": "w1"},
        ),
        SimpleNamespace(
            id="s-db",
            title="t3",
            target_agent_id=None,
            metadata={},
        ),
        SimpleNamespace(
            id="s-other",
            title="t4",
            target_agent_id="a-other",
            metadata={},
        ),
    ]
    db = wipe_data.DbSnapshot(
        url="postgresql://user:secret@host/db",
        tables=[],
        counts={},
        workspace_ids={"w1"},
        kb_ids={"kb-db"},
        agent_ids={"a-db"},
        session_ids={"s-db"},
    )

    plan = wipe_data._plan_sarvam(
        _fake_service(agents, knowledge_bases, sessions),
        db,
        all_sarvam=False,
    )

    assert set(plan.agents) == {"a-prefix", "a-db"}
    assert set(plan.knowledge_bases) == {"kb-prefix", "kb-db"}
    assert set(plan.sessions) == {"s-agent", "s-meta", "s-db"}


def test_plan_sarvam_all_sarvam_includes_everything():
    agents = [
        SimpleNamespace(id="a-prefix", name="anveshan-builder-1"),
        SimpleNamespace(id="a-other", name="unrelated"),
    ]
    knowledge_bases = [
        SimpleNamespace(id="kb-prefix", name="anveshan-kb-1"),
        SimpleNamespace(id="kb-other", name="unrelated-kb"),
    ]
    sessions = [
        SimpleNamespace(
            id="s-agent",
            title="t1",
            target_agent_id="a-prefix",
            metadata={},
        ),
        SimpleNamespace(
            id="s-other",
            title="t2",
            target_agent_id="a-other",
            metadata={},
        ),
    ]

    plan = wipe_data._plan_sarvam(
        _fake_service(agents, knowledge_bases, sessions),
        None,
        all_sarvam=True,
    )

    assert set(plan.agents) == {"a-prefix", "a-other"}
    assert set(plan.knowledge_bases) == {"kb-prefix", "kb-other"}
    assert set(plan.sessions) == {"s-agent", "s-other"}


def test_delete_sarvam_deletes_sessions_then_agents_then_knowledge_bases():
    class _Service:
        def __init__(self):
            self.calls = []

        def delete_session(self, session_id):
            self.calls.append(("session", session_id))

        def delete_agent(self, agent_id):
            self.calls.append(("agent", agent_id))

        def delete_knowledge_base(self, kb_id):
            self.calls.append(("knowledge_base", kb_id))

    service = _Service()
    plan = wipe_data.SarvamPlan(
        agents={"a1": "a1"},
        knowledge_bases={"k1": "k1"},
        sessions={"s1": "s1"},
    )

    errors, counts = wipe_data._delete_sarvam(service, plan)

    assert service.calls == [
        ("session", "s1"),
        ("agent", "a1"),
        ("knowledge_base", "k1"),
    ]
    assert counts == {"sessions": 1, "agents": 1, "knowledge_bases": 1}
    assert errors == []


def test_db_target_hides_credentials():
    target = wipe_data._db_target(
        "postgresql://user:secret@example.neon.tech:5432/neondb?sslmode=require"
    )
    assert target == "example.neon.tech:5432/neondb"


def test_normalize_db_url_accepts_postgres_and_sqlalchemy_schemes():
    assert (
        wipe_data._normalize_db_url("postgres://host/db")
        == "postgresql://host/db"
    )
    assert (
        wipe_data._normalize_db_url("postgresql+psycopg://host/db")
        == "postgresql://host/db"
    )


def test_delete_local_storage_removes_contents_but_keeps_root(tmp_path):
    base = tmp_path / "uploads"
    (base / "workspaces" / "w1").mkdir(parents=True)
    (base / "workspaces" / "w1" / "doc.txt").write_bytes(b"x")
    (base / "loose.txt").write_bytes(b"y")

    removed, errors = wipe_data._delete_local_storage(base)

    assert removed == 2
    assert errors == []
    assert base.exists()
    assert list(base.iterdir()) == []
