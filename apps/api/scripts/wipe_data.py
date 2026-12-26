#!/usr/bin/env python3
"""Wipe all Anveshan data from Sarvam, storage, and Postgres.

Usage (from apps/api):
    uv run python scripts/wipe_data.py --dry-run
    uv run python scripts/wipe_data.py --yes
    uv run python scripts/wipe_data.py --yes --all-sarvam

By default, Sarvam cleanup is Anveshan-scoped: agents and knowledge bases whose
names start with ``anveshan-`` plus any IDs referenced by Postgres rows, and
sessions belonging to those agents or carrying a workspace_id from Postgres.
Pass ``--all-sarvam`` to delete every agent, knowledge base, and session in the
Sarvam account.

The script uses the same settings as the API (apps/api/.env, repo .env, process
environment). For production, pass DATABASE_URL_DIRECT, SARVAM_API_KEY,
BLOB_READ_WRITE_TOKEN, and APP_ENV=production explicitly.
"""

from __future__ import annotations

import argparse
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import psycopg
from psycopg import sql
from sarvam_managed_agents import NotFoundError

SCRIPT_DIR = Path(__file__).resolve().parent
API_DIR = SCRIPT_DIR.parent
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from app.config import get_settings  # noqa: E402
from app.services.sarvam import SarvamService  # noqa: E402
from app.services.storage import (  # noqa: E402
    LocalStorage,
    VercelBlobStorage,
    make_storage,
)

SARVAM_PREFIX = "anveshan-"
KEEP_TABLES = {"alembic_version"}
LOCAL_STATE_FILES = (
    SCRIPT_DIR / ".demo_session.json",
    SCRIPT_DIR / ".spike_state.json",
)


@dataclass
class DbSnapshot:
    url: str
    tables: list[str]
    counts: dict[str, int]
    workspace_ids: set[str] = field(default_factory=set)
    kb_ids: set[str] = field(default_factory=set)
    agent_ids: set[str] = field(default_factory=set)
    session_ids: set[str] = field(default_factory=set)
    storage_keys: set[str] = field(default_factory=set)
    active_jobs: int = 0


@dataclass
class SarvamPlan:
    agents: dict[str, str]
    knowledge_bases: dict[str, str]
    sessions: dict[str, str]


@dataclass
class StoragePlan:
    mode: str
    location: str
    keys: list[str]
    local_base: Path | None = None


def _normalize_db_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql://" + url[len("postgres://") :]
    if url.startswith("postgresql+psycopg://"):
        return "postgresql://" + url[len("postgresql+psycopg://") :]
    return url


def _db_target(url: str) -> str:
    """Return a credential-free host/database label for display."""
    parts = urlsplit(url)
    host = parts.hostname or "?"
    if parts.port:
        host = f"{host}:{parts.port}"
    database = parts.path.lstrip("/") or "?"
    return f"{host}/{database}"


def _load_db_snapshot(url: str) -> DbSnapshot:
    with psycopg.connect(url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT tablename FROM pg_tables "
                "WHERE schemaname = current_schema() ORDER BY tablename"
            )
            tables = [
                row[0] for row in cur.fetchall() if row[0] not in KEEP_TABLES
            ]
            counts: dict[str, int] = {}
            for table in tables:
                cur.execute(
                    sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))
                )
                counts[table] = int(cur.fetchone()[0])

            snapshot = DbSnapshot(url=url, tables=tables, counts=counts)
            table_set = set(tables)
            if "workspaces" in table_set:
                cur.execute(
                    "SELECT id, kb_id, builder_agent_id, tutor_agent_id "
                    "FROM workspaces"
                )
                for workspace_id, kb_id, builder_id, tutor_id in cur.fetchall():
                    snapshot.workspace_ids.add(str(workspace_id))
                    if kb_id:
                        snapshot.kb_ids.add(str(kb_id))
                    if builder_id:
                        snapshot.agent_ids.add(str(builder_id))
                    if tutor_id:
                        snapshot.agent_ids.add(str(tutor_id))
            if "sarvam_sessions" in table_set:
                cur.execute("SELECT session_id FROM sarvam_sessions")
                snapshot.session_ids.update(
                    str(row[0]) for row in cur.fetchall() if row[0]
                )
            if "documents" in table_set:
                cur.execute("SELECT storage_key FROM documents")
                snapshot.storage_keys.update(
                    str(row[0]) for row in cur.fetchall() if row[0]
                )
            if "jobs" in table_set:
                cur.execute(
                    "SELECT count(*) FROM jobs "
                    "WHERE status IN ('queued', 'running')"
                )
                snapshot.active_jobs = int(cur.fetchone()[0])
    return snapshot


def _truncate_db(url: str, tables: list[str]) -> None:
    if not tables:
        return
    with psycopg.connect(url) as conn:
        with conn.cursor() as cur:
            cur.execute("SET lock_timeout = '10s'")
            cur.execute(
                sql.SQL("TRUNCATE TABLE {} RESTART IDENTITY CASCADE").format(
                    sql.SQL(", ").join(sql.Identifier(table) for table in tables)
                )
            )
        conn.commit()


def _plan_sarvam(
    service: Any,
    db: DbSnapshot | None,
    all_sarvam: bool,
) -> SarvamPlan:
    client = service.client
    all_agents = list(client.agents.list())
    all_kbs = list(client.knowledge_bases.list())
    all_sessions = list(
        client.agents.sessions.list(session_type="all", limit=200)
    )

    workspace_ids = db.workspace_ids if db is not None else set()
    db_agent_ids = db.agent_ids if db is not None else set()
    db_kb_ids = db.kb_ids if db is not None else set()
    db_session_ids = db.session_ids if db is not None else set()

    agents: dict[str, str] = {}
    for agent in all_agents:
        if (
            all_sarvam
            or agent.id in db_agent_ids
            or (agent.name or "").startswith(SARVAM_PREFIX)
        ):
            agents[agent.id] = agent.name or agent.id
    for agent_id in db_agent_ids:
        agents.setdefault(agent_id, agent_id)

    knowledge_bases: dict[str, str] = {}
    for kb in all_kbs:
        if (
            all_sarvam
            or kb.id in db_kb_ids
            or (kb.name or "").startswith(SARVAM_PREFIX)
        ):
            knowledge_bases[kb.id] = kb.name or kb.id
    for kb_id in db_kb_ids:
        knowledge_bases.setdefault(kb_id, kb_id)

    selected_agent_ids = set(agents)
    sessions: dict[str, str] = {}
    for session in all_sessions:
        metadata = session.metadata if isinstance(session.metadata, dict) else {}
        if (
            all_sarvam
            or session.id in db_session_ids
            or session.target_agent_id in selected_agent_ids
            or metadata.get("workspace_id") in workspace_ids
        ):
            sessions[session.id] = str(session.title or session.id)
    for session_id in db_session_ids:
        sessions.setdefault(session_id, session_id)

    return SarvamPlan(
        agents=agents,
        knowledge_bases=knowledge_bases,
        sessions=sessions,
    )


def _delete_sarvam(
    service: Any, plan: SarvamPlan
) -> tuple[list[str], dict[str, int]]:
    errors: list[str] = []
    counts = {"sessions": 0, "agents": 0, "knowledge_bases": 0}

    for session_id in sorted(plan.sessions):
        try:
            service.delete_session(session_id)
            counts["sessions"] += 1
        except NotFoundError:
            counts["sessions"] += 1
        except Exception as exc:  # noqa: BLE001 - report and continue
            errors.append(f"session {session_id}: {exc}")

    for agent_id in sorted(plan.agents):
        try:
            service.delete_agent(agent_id)
            counts["agents"] += 1
        except NotFoundError:
            counts["agents"] += 1
        except Exception as exc:  # noqa: BLE001 - report and continue
            errors.append(f"agent {agent_id}: {exc}")

    for kb_id in sorted(plan.knowledge_bases):
        try:
            service.delete_knowledge_base(kb_id)
            counts["knowledge_bases"] += 1
        except NotFoundError:
            counts["knowledge_bases"] += 1
        except Exception as exc:  # noqa: BLE001 - report and continue
            errors.append(f"knowledge base {kb_id}: {exc}")

    return errors, counts


def _plan_storage(storage: Any, db_keys: set[str]) -> StoragePlan:
    if isinstance(storage, LocalStorage):
        base = storage.base_dir
        keys = {
            str(path.relative_to(base))
            for path in base.rglob("*")
            if path.is_file()
        }
        keys.update(db_keys)
        return StoragePlan(
            mode="local",
            location=str(base),
            keys=sorted(keys),
            local_base=base,
        )
    if isinstance(storage, VercelBlobStorage):
        from vercel.blob import sync as blob

        keys = {entry.pathname for entry in blob.query_blobs(prefix="workspaces/")}
        keys.update(db_keys)
        return StoragePlan(
            mode="blob",
            location="Vercel Blob (prefix workspaces/)",
            keys=sorted(keys),
        )
    raise TypeError(f"Unsupported storage type: {type(storage).__name__}")


def _delete_local_storage(base: Path | None) -> tuple[int, list[str]]:
    if base is None or not base.exists():
        return 0, []
    errors: list[str] = []
    removed = 0
    for child in list(base.iterdir()):
        try:
            if child.is_dir():
                file_count = sum(1 for path in child.rglob("*") if path.is_file())
                shutil.rmtree(child)
                removed += file_count
            else:
                child.unlink()
                removed += 1
        except Exception as exc:  # noqa: BLE001 - report and continue
            errors.append(f"{child}: {exc}")
    return removed, errors


def _delete_blob_storage(keys: list[str]) -> tuple[int, list[str]]:
    if not keys:
        return 0, []
    from vercel.blob import sync as blob

    errors: list[str] = []
    removed = 0
    for start in range(0, len(keys), 1000):
        batch = keys[start : start + 1000]
        try:
            blob.delete_blob(batch)
            removed += len(batch)
        except blob.BlobNotFoundError:
            removed += len(batch)
        except Exception:  # noqa: BLE001 - isolate failures per key
            for key in batch:
                try:
                    blob.delete_blob(key)
                    removed += 1
                except blob.BlobNotFoundError:
                    removed += 1
                except Exception as exc:  # noqa: BLE001 - report and continue
                    errors.append(f"{key}: {exc}")
    return removed, errors


def _delete_local_state(paths: list[Path]) -> list[str]:
    errors: list[str] = []
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except Exception as exc:  # noqa: BLE001 - report and continue
            errors.append(f"{path}: {exc}")
    return errors


def _print_plan(
    settings: Any,
    db: DbSnapshot | None,
    sarvam_plan: SarvamPlan | None,
    storage_plan: StoragePlan | None,
    local_state_files: list[Path],
    *,
    all_sarvam: bool,
    dry_run: bool,
) -> None:
    print("Target:")
    print(f"  APP_ENV: {settings.app_env}")
    if db is not None:
        total_rows = sum(db.counts.values())
        print(
            f"  Postgres: {_db_target(db.url)} "
            f"({len(db.tables)} tables, {total_rows} rows)"
        )
        if db.active_jobs:
            print(
                f"  WARNING: {db.active_jobs} active job(s) found; "
                "stop the API and worker before wiping."
            )
    else:
        print("  Postgres: skipped")
    if sarvam_plan is not None:
        scope = (
            "all resources"
            if all_sarvam
            else f"names starting with {SARVAM_PREFIX!r} + DB references"
        )
        print(
            f"  Sarvam: {len(sarvam_plan.sessions)} sessions, "
            f"{len(sarvam_plan.agents)} agents, "
            f"{len(sarvam_plan.knowledge_bases)} knowledge bases "
            f"(scope: {scope})"
        )
    else:
        print("  Sarvam: skipped")
    if storage_plan is not None:
        print(
            f"  Storage: {storage_plan.mode} {storage_plan.location} "
            f"({len(storage_plan.keys)} files)"
        )
    else:
        print("  Storage: skipped")
    if local_state_files:
        print(
            "  Local state: "
            + ", ".join(path.name for path in local_state_files)
        )

    if not dry_run:
        return
    if db is not None:
        print("  Tables: " + ", ".join(
            f"{table}={count}" for table, count in db.counts.items()
        ))
    if sarvam_plan is not None:
        for label, items in (
            ("agents", sarvam_plan.agents),
            ("knowledge bases", sarvam_plan.knowledge_bases),
            ("sessions", sarvam_plan.sessions),
        ):
            if not items:
                continue
            print(f"  Sarvam {label}:")
            for resource_id, name in sorted(items.items()):
                print(f"    - {name} ({resource_id})")
    if storage_plan is not None and storage_plan.keys:
        print("  Files:")
        for key in storage_plan.keys:
            print(f"    - {key}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Wipe all Anveshan data from Sarvam, storage, and Postgres."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show what would be deleted without deleting anything.",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip the interactive DELETE confirmation.",
    )
    parser.add_argument(
        "--all-sarvam",
        action="store_true",
        help=(
            "Delete every Sarvam agent, knowledge base, and session in the "
            "account instead of only Anveshan-scoped resources."
        ),
    )
    parser.add_argument(
        "--skip-sarvam",
        action="store_true",
        help="Do not touch Sarvam resources.",
    )
    parser.add_argument(
        "--skip-storage",
        action="store_true",
        help="Do not delete stored files.",
    )
    parser.add_argument(
        "--skip-db",
        action="store_true",
        help="Do not truncate Postgres tables.",
    )
    args = parser.parse_args(argv)

    settings = get_settings()
    db_url = _normalize_db_url(
        settings.database_url_direct or settings.database_url
    )
    if not args.skip_db and not db_url:
        print(
            "Error: DATABASE_URL_DIRECT or DATABASE_URL is required",
            file=sys.stderr,
        )
        return 1
    if not args.skip_sarvam and not settings.sarvam_api_key.strip():
        print("Error: SARVAM_API_KEY is required", file=sys.stderr)
        return 1

    db_snapshot: DbSnapshot | None = None
    if not args.skip_db:
        try:
            db_snapshot = _load_db_snapshot(db_url)
        except Exception as exc:  # noqa: BLE001 - CLI error reporting
            print(f"Error reading Postgres: {exc}", file=sys.stderr)
            return 1

    storage: Any = None
    storage_plan: StoragePlan | None = None
    if not args.skip_storage:
        try:
            storage = make_storage(settings)
            if isinstance(storage, LocalStorage):
                upload_dir = Path(settings.upload_dir)
                if not upload_dir.is_absolute():
                    storage = LocalStorage(API_DIR / upload_dir)
            storage_plan = _plan_storage(
                storage,
                db_snapshot.storage_keys if db_snapshot is not None else set(),
            )
        except Exception as exc:  # noqa: BLE001 - CLI error reporting
            print(f"Error preparing storage: {exc}", file=sys.stderr)
            return 1

    local_state_files = [path for path in LOCAL_STATE_FILES if path.exists()]
    service: SarvamService | None = None
    sarvam_plan: SarvamPlan | None = None
    try:
        if not args.skip_sarvam:
            try:
                service = SarvamService(settings.sarvam_api_key)
                sarvam_plan = _plan_sarvam(
                    service, db_snapshot, args.all_sarvam
                )
            except Exception as exc:  # noqa: BLE001 - CLI error reporting
                print(f"Error listing Sarvam resources: {exc}", file=sys.stderr)
                return 1

        _print_plan(
            settings,
            db_snapshot,
            sarvam_plan,
            storage_plan,
            local_state_files,
            all_sarvam=args.all_sarvam,
            dry_run=args.dry_run,
        )

        if args.dry_run:
            print("\nDry run: nothing deleted.")
            return 0

        if not args.yes:
            print("\nThis will permanently delete the data above.")
            try:
                answer = input("Type DELETE to continue: ").strip()
            except EOFError:
                answer = ""
            if answer != "DELETE":
                print("Aborted.")
                return 1

        errors: list[str] = []
        if service is not None and sarvam_plan is not None:
            sarvam_errors, counts = _delete_sarvam(service, sarvam_plan)
            errors.extend(sarvam_errors)
            print(
                "Deleted Sarvam: "
                f"{counts['sessions']} sessions, "
                f"{counts['agents']} agents, "
                f"{counts['knowledge_bases']} knowledge bases"
            )
        if storage_plan is not None:
            if storage_plan.mode == "local":
                removed, storage_errors = _delete_local_storage(
                    storage_plan.local_base
                )
            else:
                removed, storage_errors = _delete_blob_storage(
                    storage_plan.keys
                )
            errors.extend(storage_errors)
            print(f"Deleted stored files: {removed}")

        if errors:
            print("\nCleanup errors:", file=sys.stderr)
            for error in errors:
                print(f"  - {error}", file=sys.stderr)
            print(
                "Skipping Postgres truncation because cleanup had errors; "
                "fix and re-run.",
                file=sys.stderr,
            )
            return 1

        if db_snapshot is not None:
            try:
                _truncate_db(db_url, db_snapshot.tables)
            except Exception as exc:  # noqa: BLE001 - CLI error reporting
                print(f"Error truncating Postgres: {exc}", file=sys.stderr)
                return 1
            print(f"Truncated Postgres tables: {len(db_snapshot.tables)}")

        state_errors = _delete_local_state(local_state_files)
        if state_errors:
            print("\nLocal state cleanup errors:", file=sys.stderr)
            for error in state_errors:
                print(f"  - {error}", file=sys.stderr)
            return 1

        print("Done.")
        return 0
    finally:
        if service is not None:
            service.close()


if __name__ == "__main__":
    raise SystemExit(main())
