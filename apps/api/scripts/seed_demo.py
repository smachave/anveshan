"""Seed a demo Anveshan workspace through the public API.

The script is idempotent: it stores the demo user's session cookie in
``apps/api/scripts/.demo_session.json`` and reuses an existing workspace with
the same title unless ``--force`` is passed.

Examples:
    python apps/api/scripts/seed_demo.py --base-url http://localhost:8000
    python apps/api/scripts/seed_demo.py --base-url https://anveshan.vercel.app
    python apps/api/scripts/seed_demo.py --base-url https://anveshan.vercel.app --force
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx

SCRIPT_DIR = Path(__file__).resolve().parent
SESSION_FILE = SCRIPT_DIR / ".demo_session.json"
DEFAULT_TITLE = "Demo: How We Remember What We Read"
DEFAULT_LANGUAGE = "en-IN"

SAMPLE_DOCUMENT = """How We Remember What We Read

Reading a book is not the same as remembering it. Memory works best when a
reader pauses, explains ideas in their own words, and connects new material to
what they already know. This short guide explores practical ways to turn
reading into durable understanding.

Active recall
Instead of rereading a chapter, close the book and try to explain its main
argument from memory. Retrieval strengthens memory more than passive review.
When recall fails, reopening the text reveals exactly which gap to study next.

Spaced repetition
Reviewing an idea after a short delay, then again after a longer delay, helps
move it into long-term memory. A simple schedule might revisit a chapter after
one day, one week, and one month.

Elaboration
Asking "why is this true?" and "how does this connect to something I know?"
forces the brain to build richer associations. Elaboration makes an idea easier
to retrieve later and exposes shallow understanding.

The Feynman technique
Explain a concept in plain language as if teaching a beginner. When the
explanation becomes vague or jargon-heavy, return to the source and study that
part again. Simple explanations reveal the structure of an idea.

Note-taking that works
Notes are most useful when they are selective and rewritten in the reader's own
words. A mind map can show how chapters relate to one another, while a short
summary captures the central claim. The goal is not to copy the book but to
build a personal model of it.

A slow reading loop
Choose a branch of the topic, read about it, explain it, and ask a follow-up
question. Then decide whether to go deeper or move on. This slow loop keeps
attention focused on what matters and turns reading into a conversation.
"""


def _load_session() -> dict[str, Any]:
    if not SESSION_FILE.exists():
        return {}
    try:
        data = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_session(data: dict[str, Any]) -> None:
    SESSION_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def _client(base_url: str, cookies: dict[str, str] | None = None) -> httpx.Client:
    client = httpx.Client(base_url=base_url.rstrip("/"), timeout=120.0)
    for name, value in (cookies or {}).items():
        client.cookies.set(name, value)
    return client


def _cookie_dict(client: httpx.Client) -> dict[str, str]:
    return {cookie.name: cookie.value for cookie in client.cookies.jar}


def _wait_for_job(
    client: httpx.Client,
    workspace_id: str,
    *,
    timeout: float = 240.0,
    poll_interval: float = 2.0,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    last_status = "unknown"
    while time.monotonic() < deadline:
        response = client.get(f"/api/workspaces/{workspace_id}")
        response.raise_for_status()
        snapshot = response.json()
        status = snapshot["workspace"]["status"]
        active_job = snapshot.get("active_job")
        if status == "error":
            raise RuntimeError(
                f"Workspace entered error state: {snapshot['workspace'].get('error_message')}"
            )
        if status == "ready" and active_job is None:
            return snapshot
        if status != last_status:
            print(f"  status: {status}")
            last_status = status
        time.sleep(poll_interval)
    raise TimeoutError(f"Timed out waiting for workspace {workspace_id}")


def _find_existing(client: httpx.Client, title: str) -> dict[str, Any] | None:
    response = client.get("/api/workspaces")
    response.raise_for_status()
    for workspace in response.json():
        if workspace.get("title") == title:
            return workspace
    return None


def _expand_first_branch(
    client: httpx.Client,
    workspace_id: str,
    snapshot: dict[str, Any],
) -> dict[str, Any]:
    nodes = snapshot.get("nodes", [])
    branches = sorted(
        (node for node in nodes if node.get("depth") == 1),
        key=lambda node: (node.get("sort_order", 0), node.get("created_at", "")),
    )
    if not branches:
        print("  no top-level branch found to expand")
        return snapshot
    target = branches[0]
    print(f"  expanding branch: {target['title']}")
    response = client.post(
        f"/api/workspaces/{workspace_id}/expand",
        json={"node_id": target["id"]},
    )
    response.raise_for_status()
    snapshot = _wait_for_job(client, workspace_id)
    print(
        f"  expanded: {len(snapshot.get('nodes', []))} nodes, "
        f"{len(snapshot.get('sources', []))} sources"
    )
    return snapshot


def seed(
    base_url: str,
    *,
    title: str = DEFAULT_TITLE,
    language_code: str = DEFAULT_LANGUAGE,
    force: bool = False,
    expand: bool = True,
) -> int:
    saved = _load_session()
    cookies = saved.get("cookies") if isinstance(saved.get("cookies"), dict) else None
    client = _client(base_url, cookies)
    try:
        existing = _find_existing(client, title)
        if existing is not None and not force:
            workspace_id = existing["id"]
            print(f"Demo workspace already exists: {workspace_id}")
            snapshot = client.get(f"/api/workspaces/{workspace_id}").json()
            if snapshot["workspace"]["status"] != "ready":
                snapshot = _wait_for_job(client, workspace_id)
            if expand and not any(
                node.get("explored_at") for node in snapshot.get("nodes", [])
            ):
                snapshot = _expand_first_branch(client, workspace_id, snapshot)
            _print_result(base_url, workspace_id, client)
            return 0

        if existing is not None and force:
            print(f"Deleting existing demo workspace {existing['id']}…")
            delete_response = client.delete(f"/api/workspaces/{existing['id']}")
            if delete_response.status_code not in (204, 404):
                delete_response.raise_for_status()

        print(f"Creating demo workspace on {base_url}…")
        response = client.post(
            "/api/workspaces",
            data={
                "mode": "document",
                "language_code": language_code,
                "title": title,
                "prompt": "A practical guide to remembering what you read.",
            },
            files={
                "file": (
                    "how-we-remember.txt",
                    SAMPLE_DOCUMENT.encode("utf-8"),
                    "text/plain",
                )
            },
        )
        response.raise_for_status()
        created = response.json()
        workspace_id = created["workspace_id"]
        print(f"  queued workspace {workspace_id} (job {created['job_id']})")
        snapshot = _wait_for_job(client, workspace_id)
        print(
            f"  ready: {len(snapshot.get('nodes', []))} nodes, "
            f"{len(snapshot.get('sources', []))} sources"
        )
        if expand:
            snapshot = _expand_first_branch(client, workspace_id, snapshot)

        _save_session({"base_url": base_url, "cookies": _cookie_dict(client)})
        _print_result(base_url, workspace_id, client)
        return 0
    finally:
        client.close()


def _print_result(base_url: str, workspace_id: str, client: httpx.Client) -> None:
    cookies = _cookie_dict(client)
    cookie_value = cookies.get("anveshan_session", "")
    url = f"{base_url.rstrip('/')}/workspaces/{workspace_id}"
    print("")
    print("Demo workspace ready:")
    print(f"  URL: {url}")
    if cookie_value:
        print("  Cookie instructions:")
        print("    Open the URL in a browser and set this cookie for the site:")
        print(f"      anveshan_session={cookie_value}")
        print("    Or reuse the saved cookie jar in apps/api/scripts/.demo_session.json.")
    else:
        print("  No session cookie was returned by the API.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed an Anveshan demo workspace")
    parser.add_argument(
        "--base-url",
        default="http://localhost:8000",
        help="API base URL (default: http://localhost:8000)",
    )
    parser.add_argument("--title", default=DEFAULT_TITLE, help="Demo workspace title")
    parser.add_argument(
        "--language-code",
        default=DEFAULT_LANGUAGE,
        help="Content language code (default: en-IN)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Delete and recreate an existing demo workspace",
    )
    parser.add_argument(
        "--no-expand",
        action="store_true",
        help="Skip expanding the first branch",
    )
    args = parser.parse_args(argv)
    try:
        return seed(
            args.base_url,
            title=args.title,
            language_code=args.language_code,
            force=args.force,
            expand=not args.no_expand,
        )
    except Exception as exc:  # noqa: BLE001 - CLI error reporting
        print(f"Seed failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
