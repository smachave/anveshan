#!/usr/bin/env python3
"""Phase 0 Sarvam spike.

This is a throwaway verification script, not production code. It checks the Sarvam
Managed Agents, Knowledge Base, structured output, web search, citation, STT and TTS
behaviors that the Anveshan plan depends on.

Usage:
    python apps/api/scripts/spike_sarvam.py
    python apps/api/scripts/spike_sarvam.py --keep
    python apps/api/scripts/spike_sarvam.py --cleanup
    python apps/api/scripts/spike_sarvam.py --dry-run

The key is read from SARVAM_API_KEY (or a local .env file). It is never printed.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import dataclasses
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover - python-dotenv is optional
    load_dotenv = None

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from sarvam_managed_agents import (
    AgentSpec,
    ConflictError,
    Limits,
    ModelSettings,
    Reasoning,
    SarvamError,
    SarvamManagedAgents,
    WebSearchTool,
    upload_document,
)
from sarvam_managed_agents._compose.output import output_schema
from sarvamai import SarvamAI

# ---------------------------------------------------------------------------
# Paths and constants
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parents[2]
DEFAULT_STATE_FILE = SCRIPT_DIR / ".spike_state.json"
DEFAULT_OUTPUT_FILE = SCRIPT_DIR / "spike_results.json"
DEFAULT_ARTIFACT_DIR = SCRIPT_DIR / "spike_artifacts"

KB_NAME = "anveshan-spike"
BUILDER_NAME = "anveshan-spike-builder"
TUTOR_NAME = "anveshan-spike-tutor"
WEB_BUILDER_NAME = "anveshan-spike-web-builder"
HYBRID_BUILDER_NAME = "anveshan-spike-hybrid-builder"

MODEL = "sarvam-105b"
FALLBACK_MODEL = "deepseekv4.1-flash-1017"

# Candidate default speakers for the 11-language set. The script tests each one and
# records the first that works. Odia speaker IDs use the `or` tag while the language
# code is `od-IN` (Sarvam docs).
DEFAULT_SPEAKERS: dict[str, list[str]] = {
    "en-IN": ["aparna_en_edtech", "shubh_en_narration", "simran_en_edtech"],
    "hi-IN": ["ishita_hi_edtech", "shubh_hi_ecomm", "roopa_hi_narration"],
    "bn-IN": ["roopa_bn_conversational", "arnab_bn_conversation"],
    "kn-IN": ["chaitra_kn_narration", "chetan_kn_conversation"],
    "ml-IN": ["sreejith_ml_customer", "shubh_enhi_ads"],
    "ta-IN": ["gokul_ta_narration", "vijay_ta_narration"],
    "mr-IN": ["mrunal_mr_narration", "neha_mr_narration"],
    "te-IN": ["kavitha_te_narration", "tarun_te_narration"],
    "pa-IN": ["harpreet_pa_narration", "anand_pa_customer"],
    "gu-IN": ["pooja_gu_conversational", "bhavik_gu_conversation"],
    "od-IN": ["ipsita_or_customer", "shubh_enhi_ads"],
}

LANGUAGE_SAMPLES: dict[str, str] = {
    "en-IN": "Hello, this is a short voice test for Anveshan.",
    "hi-IN": "नमस्ते, यह अन्वेषण के लिए एक छोटा वॉइस परीक्षण है।",
    "bn-IN": "নমস্কার, এটি অন্বেষণের জন্য একটি ছোট ভয়েস পরীক্ষা।",
    "kn-IN": "ನಮಸ್ಕಾರ, ಇದು ಅನ್ವೇಷಣೆಗಾಗಿ ಒಂದು ಸಣ್ಣ ಧ್ವನಿ ಪರೀಕ್ಷೆ.",
    "ml-IN": "നമസ്കാരം, ഇത് അൻവേഷണത്തിനുള്ള ഒരു ചെറിയ വോയ്സ് പരീക്ഷണമാണ്.",
    "ta-IN": "வணக்கம், இது அன்வேஷனுக்கான ஒரு சிறிய குரல் சோதனை.",
    "mr-IN": "नमस्कार, ही अन्वेषणासाठी एक छोटी व्हॉइस चाचणी आहे.",
    "te-IN": "నమస్కారం, ఇది అన్వేషణ కోసం ఒక చిన్న వాయిస్ పరీక్ష.",
    "pa-IN": "ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਇਹ ਅਨਵੇਸ਼ਣ ਲਈ ਇੱਕ ਛੋਟਾ ਵੌਇਸ ਟੈਸਟ ਹੈ।",
    "gu-IN": "નમસ્તે, આ અન્વેષણ માટે એક નાનું વોઇસ પરીક્ષણ છે.",
    "od-IN": "ନମସ୍କାର, ଏହା ଅନ୍ୱେଷଣ ପାଇଁ ଏକ ଛୋଟ ଭଏସ୍ ପରୀକ୍ଷା।",
}

SAMPLE_DOC_A = """Anveshan Spike Document A

The capital of the fictional island of Maravela is Port Surya.
The Maravela Observatory was founded in 1987 by Dr. Leela Rao.
The island's national bird is the silver heron.
The Maravela tidal clock has thirteen markings.
"""

SAMPLE_DOC_B = """Anveshan Spike Document B

The fictional city of Nandipur is famous for its blue pottery.
The Nandipur Museum opened in 2004 and houses the Amber Compass.
The city's annual festival is called Deepotsav Nandipur.
The Nandipur library has 42,000 books.
"""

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
answer is not in the sources, say so instead of inventing it. Write in the language
requested by the user's message.
"""

# ---------------------------------------------------------------------------
# MapPatch contract (Pydantic -> JSON Schema for Sarvam output_schema)
# ---------------------------------------------------------------------------


class SourceRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ref: str = Field(description="Document filename/title or web URL")
    quote: Optional[str] = Field(
        default=None, description="Short supporting quote (optional)"
    )


class ChildBranch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Branch title")
    hook: str = Field(description="One-line teaser")
    suggested_questions: list[str] = Field(
        max_length=4, description="Suggested follow-up questions"
    )
    source_refs: list[SourceRef] = Field(
        max_length=5, description="Supporting sources"
    )


class Root(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Root title")
    overview: str = Field(description="Root overview")


class MapPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["initial", "expand"] = Field(description="Patch action")
    target_node_id: Optional[str] = Field(
        description="Target node ID for expand, null for initial"
    )
    root: Optional[Root] = Field(
        description="Root node for initial, null for expand"
    )
    target_explanation: Optional[str] = Field(
        description="Explanation for expand, null for initial"
    )
    key_points: list[str] = Field(max_length=5, description="Key points")
    children: list[ChildBranch] = Field(
        max_length=6, description="Direct children only"
    )
    suggested_questions: list[str] = Field(
        max_length=4, description="Suggested questions"
    )


# ---------------------------------------------------------------------------
# Small utilities
# ---------------------------------------------------------------------------


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def redact(value: Any, secret: str) -> Any:
    """Recursively replace the API key in anything we print or save."""
    if not secret:
        return value
    if isinstance(value, str):
        return value.replace(secret, "[REDACTED]")
    if isinstance(value, bytes):
        return value.replace(secret.encode(), b"[REDACTED]")
    if isinstance(value, dict):
        return {k: redact(v, secret) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact(v, secret) for v in value]
    return value


def json_safe(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return json_safe(dataclasses.asdict(value))
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    if isinstance(value, (datetime,)):
        return value.isoformat()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def truncate(value: Any, max_chars: int = 1200) -> Any:
    """Keep result JSON readable: truncate long strings recursively."""
    if isinstance(value, str):
        return value if len(value) <= max_chars else value[:max_chars] + "...[truncated]"
    if isinstance(value, dict):
        return {k: truncate(v, max_chars) for k, v in value.items()}
    if isinstance(value, list):
        return [truncate(v, max_chars) for v in value]
    return value


def error_info(exc: BaseException, secret: str) -> dict[str, Any]:
    info: dict[str, Any] = {
        "type": type(exc).__name__,
        "message": redact(str(exc), secret),
    }
    for attr in ("status", "code", "reason", "request_id"):
        if hasattr(exc, attr):
            info[attr] = redact(getattr(exc, attr), secret)
    if hasattr(exc, "body"):
        info["body"] = truncate(redact(json_safe(getattr(exc, "body")), secret))
    return info


@contextlib.contextmanager
def timed():
    start = time.perf_counter()
    box = {"seconds": 0.0}
    try:
        yield box
    finally:
        box["seconds"] = round(time.perf_counter() - start, 3)


def log(section: str, message: str) -> None:
    print(f"[{section}] {message}", flush=True)


def load_key() -> str | None:
    if load_dotenv is not None:
        # Load repo-root .env first, then apps/api/.env if present.
        load_dotenv(REPO_ROOT / ".env")
        load_dotenv(SCRIPT_DIR.parent / ".env")
    key = os.environ.get("SARVAM_API_KEY")
    return key.strip() if key and key.strip() else None


def load_state(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_state(path: Path, state: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def add_state_list(state: dict[str, Any], key: str, value: str) -> None:
    values = state.setdefault(key, [])
    if value and value not in values:
        values.append(value)


def add_state_agent(state: dict[str, Any], role: str, agent_id: str) -> None:
    agents = state.setdefault("agents", {})
    agents[role] = agent_id


def write_artifact(artifact_dir: Path, name: str, data: bytes) -> Path:
    artifact_dir.mkdir(parents=True, exist_ok=True)
    path = artifact_dir / name
    path.write_bytes(data)
    return path


def ensure_sample_docs(
    artifact_dir: Path, doc_a: str | None, doc_b: str | None
) -> tuple[Path, Path, bool]:
    """Return (path_a, path_b, generated)."""
    if doc_a and doc_b:
        return Path(doc_a), Path(doc_b), False
    artifact_dir.mkdir(parents=True, exist_ok=True)
    path_a = Path(doc_a) if doc_a else artifact_dir / "sample_a.txt"
    path_b = Path(doc_b) if doc_b else artifact_dir / "sample_b.txt"
    if not doc_a:
        path_a.write_text(SAMPLE_DOC_A, encoding="utf-8")
    if not doc_b:
        path_b.write_text(SAMPLE_DOC_B, encoding="utf-8")
    return path_a, path_b, True


def mime_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return "application/pdf"
    if suffix in (".md", ".markdown"):
        return "text/markdown"
    if suffix == ".txt":
        return "text/plain"
    return "application/octet-stream"


# ---------------------------------------------------------------------------
# Sarvam helpers
# ---------------------------------------------------------------------------


def agent_snapshot(sarvam: SarvamManagedAgents, agent_id: str) -> dict[str, Any]:
    agent = sarvam.agents.get(agent_id)
    return {
        "id": agent.id,
        "name": agent.name,
        "live_version": agent.live_version,
        "version_state": agent.version_state,
        "deploy_state": agent.deploy_state,
        "scope": agent.scope,
    }


def session_snapshot(sarvam: SarvamManagedAgents, session_id: str) -> dict[str, Any]:
    session = sarvam.agents.sessions.get(session_id)
    return {
        "id": session.id,
        "last_agent_version": session.last_agent_version,
        "end_user_id": session.end_user_id,
        "title": session.title,
        "active_response_id": session.active_response_id,
    }


def summarize_events(events: list[dict[str, Any]]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    samples: dict[str, Any] = {}
    for event in events:
        kind = str(event.get("type", "unknown"))
        counts[kind] = counts.get(kind, 0) + 1
        if kind not in samples:
            samples[kind] = truncate(event, 800)
    return {"counts": counts, "samples": samples}


def extract_text(events: list[dict[str, Any]]) -> str:
    return "".join(
        str(event.get("delta", ""))
        for event in events
        if event.get("type") == "text-delta"
    )


def stream_turn(
    session: Any, text: str
) -> dict[str, Any]:
    events: list[dict[str, Any]] = []
    with timed() as elapsed:
        with session.turns.stream(input=text) as stream:
            for event in stream:
                events.append(json_safe(dict(event)))
            response_id = stream.response_id
            last_event_id = stream.last_event_id
    return {
        "events": events,
        "response_id": response_id,
        "last_event_id": last_event_id,
        "text": extract_text(events),
        "latency_seconds": elapsed["seconds"],
    }


def turn_snapshot(session: Any, response_id: str | None) -> dict[str, Any]:
    if not response_id:
        return {"error": "no response_id from stream"}
    turn = session.turns.get(response_id)
    return {
        "response_id": turn.response_id,
        "status": turn.status,
        "structured_output": json_safe(turn.structured_output),
        "output_citations": json_safe(turn.output_citations),
        "output_errors": json_safe(turn.output_errors),
        "output_note": turn.output_note,
        "output_skipped": turn.output_skipped,
        "usage": json_safe(turn.usage),
        "output_parts": truncate(
            [
                {
                    "role": message.role,
                    "parts": [
                        {
                            "type": part.get("type"),
                            "keys": sorted(part.keys()),
                            "text": part.get("text"),
                            "data": part.get("data"),
                        }
                        for part in message.parts
                    ],
                }
                for message in (turn.output or [])
            ],
            1000,
        ),
    }


def session_history_snapshot(session: Any) -> dict[str, Any]:
    messages = session.messages.history()
    return {
        "message_count": len(messages),
        "messages": truncate(
            [
                {
                    "id": message.id,
                    "role": message.role,
                    "part_types": [part.get("type") for part in message.parts],
                    "parts": [
                        {
                            "type": part.get("type"),
                            "keys": sorted(part.keys()),
                            "text": part.get("text"),
                            "data": part.get("data"),
                        }
                        for part in message.parts
                    ],
                }
                for message in messages
            ],
            1000,
        ),
    }


def citation_summary(citations: Any) -> dict[str, Any]:
    if not isinstance(citations, list):
        return {"count": 0, "items": []}
    items = []
    for citation in citations:
        if not isinstance(citation, dict):
            items.append({"raw": str(citation)})
            continue
        items.append(
            {
                "keys": sorted(citation.keys()),
                "cite_id": citation.get("cite_id"),
                "type": citation.get("type"),
                "url": citation.get("url"),
                "title": citation.get("title"),
                "filename": citation.get("filename"),
                "page": citation.get("page"),
                "raw": truncate(citation, 600),
            }
        )
    return {"count": len(items), "items": items}


def contains_any(text: str, needles: list[str]) -> bool:
    lowered = (text or "").lower()
    return any(needle.lower() in lowered for needle in needles if needle)


def citation_mentions(citations: Any, needles: list[str]) -> bool:
    if not isinstance(citations, list):
        return False
    blob = json.dumps(citations, ensure_ascii=False).lower()
    return any(needle.lower() in blob for needle in needles if needle)


def script_ratio(text: str, ranges: list[tuple[int, int]]) -> float:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return 0.0
    matched = sum(
        1
        for ch in letters
        if any(start <= ord(ch) <= end for start, end in ranges)
    )
    return round(matched / len(letters), 3)


DEVANAGARI = [(0x0900, 0x097F)]
TAMIL = [(0x0B80, 0x0BFF)]


def build_builder_spec(
    name: str,
    *,
    kb_id: str | None,
    web_search: bool,
    instructions: str = BUILDER_INSTRUCTIONS,
) -> AgentSpec:
    tools = [WebSearchTool()] if web_search else []
    return AgentSpec(
        name=name,
        description="Anveshan Phase 0 spike builder",
        instructions=instructions,
        model=MODEL,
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
    web_search: bool = False,
    instructions: str = TUTOR_INSTRUCTIONS,
) -> AgentSpec:
    tools = [WebSearchTool()] if web_search else []
    return AgentSpec(
        name=name,
        description="Anveshan Phase 0 spike tutor",
        instructions=instructions,
        model=MODEL,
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


def apply_agent(
    sarvam: SarvamManagedAgents,
    spec: AgentSpec,
    state: dict[str, Any],
    state_path: Path,
    role: str,
    publish_bindings: bool = False,
) -> dict[str, Any]:
    log("agents", f"applying {spec.name} ...")
    with timed() as elapsed:
        result = sarvam.agents.apply(spec, publish_bindings=publish_bindings)
    add_state_agent(state, role, result.agent_id)
    save_state(state_path, state)
    snapshot = agent_snapshot(sarvam, result.agent_id)
    out = {
        "role": role,
        "agent_id": result.agent_id,
        "name": spec.name,
        "action": result.action,
        "version": result.version,
        "live_version": snapshot.get("live_version"),
        "version_state": snapshot.get("version_state"),
        "published": [json_safe(x) for x in result.published],
        "attached": [json_safe(x) for x in result.attached],
        "detached": [json_safe(x) for x in result.detached],
        "apply_seconds": elapsed["seconds"],
        "snapshot": snapshot,
    }
    log(
        "agents",
        f"{spec.name}: action={result.action} version={result.version} "
        f"live={snapshot.get('live_version')} ({elapsed['seconds']}s)",
    )
    return out


def force_new_version(
    sarvam: SarvamManagedAgents, agent_id: str, note: str
) -> dict[str, Any]:
    """Save and deploy a new version, making a harmless instruction edit if needed."""
    agent = sarvam.agents.get(agent_id)
    out: dict[str, Any] = {"agent_id": agent_id, "note": note}
    try:
        with timed() as elapsed:
            saved = agent.versions.save(note=note)
        out["saved_version"] = saved.version
        out["save_seconds"] = elapsed["seconds"]
        out["instruction_edited"] = False
    except ConflictError as exc:
        out["first_save_error"] = error_info(exc, "")
        # NO_CHANGES: make a harmless edit so the draft differs, then save again.
        current = agent.instructions.get().data
        marker = f"\n\n[Phase 0 spike fallback {uuid.uuid4().hex[:8]}]"
        agent.instructions.replace(data=current + marker)
        with timed() as elapsed:
            saved = agent.versions.save(note=note)
        out["saved_version"] = saved.version
        out["save_seconds"] = elapsed["seconds"]
        out["instruction_edited"] = True
    with timed() as elapsed:
        agent.deploy(version=out["saved_version"])
    out["deploy_seconds"] = elapsed["seconds"]
    out["snapshot"] = agent_snapshot(sarvam, agent_id)
    return out


# ---------------------------------------------------------------------------
# Spike sections
# ---------------------------------------------------------------------------


def section_kb_and_agents(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
    doc_a: Path,
    doc_b: Path,
    artifact_dir: Path,
    question_a: str,
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    log("kb", f"creating knowledge base {KB_NAME!r} ...")
    with timed() as elapsed:
        kb = sarvam.knowledge_bases.create(
            name=KB_NAME, description="Anveshan Phase 0 spike knowledge base"
        )
    state["kb_id"] = kb.id
    save_state(state_path, state)
    result["kb"] = {
        "id": kb.id,
        "name": kb.name,
        "scope": kb.scope,
        "create_seconds": elapsed["seconds"],
    }
    log("kb", f"created {kb.id} ({elapsed['seconds']}s)")

    log("kb", f"uploading document A {doc_a.name} ...")
    data_a = doc_a.read_bytes()
    with timed() as elapsed:
        doc_info_a = upload_document(
            kb.id,
            doc_a.name,
            data_a,
            mime_type=mime_for(doc_a),
            wait=True,
            timeout=300.0,
            poll_seconds=1.0,
            client=sarvam,
        )
    add_state_list(state, "file_ids", doc_info_a.id)
    save_state(state_path, state)
    result["doc_a"] = {
        "id": doc_info_a.id,
        "filename": doc_info_a.filename,
        "status": doc_info_a.status,
        "duplicate": doc_info_a.duplicate,
        "error": doc_info_a.error,
        "upload_to_ready_seconds": elapsed["seconds"],
        "size_bytes": len(data_a),
        "sha256": hashlib.sha256(data_a).hexdigest(),
    }
    log(
        "kb",
        f"doc A {doc_info_a.id}: status={doc_info_a.status} "
        f"({elapsed['seconds']}s)",
    )

    # Search immediately after ready to confirm the index is queryable.
    with timed() as elapsed:
        hits = sarvam.knowledge_bases.search(
            query=question_a,
            collection_ids=[kb.id],
            size=5,
        )
    result["doc_a_search"] = {
        "seconds": elapsed["seconds"],
        "hits": [
            {
                "filename": getattr(hit, "filename", None),
                "score": getattr(hit, "score", None),
                "content": truncate(getattr(hit, "content", None), 400),
            }
            for hit in (hits.data or [])
        ],
    }

    builder = apply_agent(
        sarvam,
        build_builder_spec(BUILDER_NAME, kb_id=kb.id, web_search=False),
        state,
        state_path,
        "builder",
        publish_bindings=True,
    )
    tutor = apply_agent(
        sarvam,
        build_tutor_spec(TUTOR_NAME, kb_id=kb.id, web_search=False),
        state,
        state_path,
        "tutor",
        publish_bindings=True,
    )
    result["builder"] = builder
    result["tutor"] = tutor
    return result


def section_critical_kb_add(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
    doc_b: Path,
    *,
    question_a: str,
    question_b: str,
    expect_a: list[str],
    expect_b: list[str],
    doc_a_name: str,
    doc_b_name: str,
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    tutor_id = state["agents"]["tutor"]
    builder_id = state["agents"]["builder"]
    kb_id = state["kb_id"]

    tutor_before = agent_snapshot(sarvam, tutor_id)
    builder_before = agent_snapshot(sarvam, builder_id)
    result["before"] = {"tutor": tutor_before, "builder": builder_before}

    log("critical", "starting tutor session (with end_user_id) ...")
    tutor_agent = sarvam.agents.get(tutor_id)
    session = tutor_agent.sessions.create(
        title="Phase 0 critical KB file-add test",
        end_user_id="anveshan-spike-user",
    )
    add_state_list(state, "session_ids", session.id)
    save_state(state_path, state)
    result["session_id"] = session.id
    result["session_initial"] = session_snapshot(sarvam, session.id)

    log("critical", "asking question about document A ...")
    try:
        turn_a = stream_turn(session, question_a)
        details_a = turn_snapshot(session, turn_a["response_id"])
        result["question_a"] = {
            "prompt": question_a,
            "answer": turn_a["text"],
            "latency_seconds": turn_a["latency_seconds"],
            "event_summary": summarize_events(turn_a["events"]),
            "turn": details_a,
            "citations": citation_summary(details_a.get("output_citations")),
            "contains_expected": contains_any(turn_a["text"], expect_a),
            "cites_doc_a": citation_mentions(
                details_a.get("output_citations"),
                [doc_a_name, "sample_a", "document a"],
            ),
        }
        log(
            "critical",
            f"answer A: contains_expected={result['question_a']['contains_expected']} "
            f"citations={result['question_a']['citations']['count']} "
            f"({turn_a['latency_seconds']}s)",
        )
    except Exception as exc:
        result["question_a"] = {"prompt": question_a, "error": error_info(exc, "")}
        log("critical", f"answer A failed: {type(exc).__name__}")

    log("critical", f"uploading document B {doc_b.name} to the same KB ...")
    data_b = doc_b.read_bytes()
    with timed() as elapsed:
        doc_info_b = upload_document(
            kb_id,
            doc_b.name,
            data_b,
            mime_type=mime_for(doc_b),
            wait=True,
            timeout=300.0,
            poll_seconds=1.0,
            client=sarvam,
        )
    add_state_list(state, "file_ids", doc_info_b.id)
    save_state(state_path, state)
    result["doc_b"] = {
        "id": doc_info_b.id,
        "filename": doc_info_b.filename,
        "status": doc_info_b.status,
        "duplicate": doc_info_b.duplicate,
        "error": doc_info_b.error,
        "upload_to_ready_seconds": elapsed["seconds"],
        "size_bytes": len(data_b),
        "sha256": hashlib.sha256(data_b).hexdigest(),
    }
    log(
        "critical",
        f"doc B {doc_info_b.id}: status={doc_info_b.status} "
        f"({elapsed['seconds']}s)",
    )

    with timed() as elapsed:
        hits_b = sarvam.knowledge_bases.search(
            query=question_b,
            collection_ids=[kb_id],
            size=5,
        )
    result["doc_b_search"] = {
        "seconds": elapsed["seconds"],
        "hits": [
            {
                "filename": getattr(hit, "filename", None),
                "score": getattr(hit, "score", None),
                "content": truncate(getattr(hit, "content", None), 400),
            }
            for hit in (hits_b.data or [])
        ],
    }

    tutor_after = agent_snapshot(sarvam, tutor_id)
    builder_after = agent_snapshot(sarvam, builder_id)
    result["after_upload"] = {"tutor": tutor_after, "builder": builder_after}
    result["agent_version_changed"] = {
        "tutor": tutor_after.get("live_version") != tutor_before.get("live_version"),
        "builder": builder_after.get("live_version") != builder_before.get("live_version"),
    }
    try:
        result["session_after_upload"] = session_snapshot(sarvam, session.id)
    except Exception as exc:
        result["session_after_upload"] = {"error": error_info(exc, "")}

    log("critical", "asking question about document B in the SAME session ...")
    try:
        turn_b = stream_turn(session, question_b)
        details_b = turn_snapshot(session, turn_b["response_id"])
        sees_b = contains_any(turn_b["text"], expect_b) or citation_mentions(
            details_b.get("output_citations"), [doc_b_name, "sample_b", "document b"]
        )
        result["question_b_same_session"] = {
            "prompt": question_b,
            "answer": turn_b["text"],
            "latency_seconds": turn_b["latency_seconds"],
            "event_summary": summarize_events(turn_b["events"]),
            "turn": details_b,
            "citations": citation_summary(details_b.get("output_citations")),
            "contains_expected": contains_any(turn_b["text"], expect_b),
            "cites_doc_b": citation_mentions(
                details_b.get("output_citations"), [doc_b_name, "sample_b", "document b"]
            ),
            "sees_doc_b": sees_b,
        }
        try:
            result["session_after_question_b"] = session_snapshot(sarvam, session.id)
        except Exception as exc:
            result["session_after_question_b"] = {"error": error_info(exc, "")}
        result["session_continued"] = (
            result["session_after_question_b"].get("id") == session.id
        )
        log(
            "critical",
            f"answer B in same session: sees_doc_b={sees_b} "
            f"citations={result['question_b_same_session']['citations']['count']} "
            f"({turn_b['latency_seconds']}s)",
        )
    except Exception as exc:
        sees_b = False
        result["question_b_same_session"] = {
            "prompt": question_b,
            "error": error_info(exc, ""),
            "sees_doc_b": False,
        }
        try:
            result["session_after_question_b"] = session_snapshot(sarvam, session.id)
        except Exception as snap_exc:
            result["session_after_question_b"] = {"error": error_info(snap_exc, "")}
        result["session_continued"] = False
        log("critical", f"answer B in same session failed: {type(exc).__name__}")

    result["same_session_sees_new_file"] = bool(sees_b)
    result["fallback_required"] = not bool(sees_b)

    if result["fallback_required"]:
        log("critical", "fallback: saving/deploying new versions and starting a new session ...")
        fallback: dict[str, Any] = {}
        try:
            fallback["tutor"] = force_new_version(
                sarvam, tutor_id, "Phase 0 spike fallback after KB file add"
            )
        except Exception as exc:
            fallback["tutor_error"] = error_info(exc, "")
        try:
            fallback["builder"] = force_new_version(
                sarvam, builder_id, "Phase 0 spike fallback after KB file add"
            )
        except Exception as exc:
            fallback["builder_error"] = error_info(exc, "")
        fallback["after_redeploy"] = {
            "tutor": agent_snapshot(sarvam, tutor_id),
            "builder": agent_snapshot(sarvam, builder_id),
        }
        try:
            tutor_agent = sarvam.agents.get(tutor_id)
            new_session = tutor_agent.sessions.create(
                title="Phase 0 critical KB file-add fallback"
            )
            add_state_list(state, "session_ids", new_session.id)
            save_state(state_path, state)
            fallback["new_session_id"] = new_session.id
            turn_b2 = stream_turn(new_session, question_b)
            details_b2 = turn_snapshot(new_session, turn_b2["response_id"])
            sees_b2 = contains_any(turn_b2["text"], expect_b) or citation_mentions(
                details_b2.get("output_citations"),
                [doc_b_name, "sample_b", "document b"],
            )
            fallback["question_b_new_session"] = {
                "answer": turn_b2["text"],
                "latency_seconds": turn_b2["latency_seconds"],
                "event_summary": summarize_events(turn_b2["events"]),
                "turn": details_b2,
                "citations": citation_summary(details_b2.get("output_citations")),
                "contains_expected": contains_any(turn_b2["text"], expect_b),
                "sees_doc_b": sees_b2,
            }
            fallback["works"] = bool(sees_b2)
            log("critical", f"fallback new session sees_doc_b={sees_b2}")
        except Exception as exc:
            fallback["new_session_error"] = error_info(exc, "")
            fallback["works"] = False
        result["fallback"] = fallback
    else:
        result["fallback"] = None

    return result


def section_structured_output(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    builder_id = state["agents"]["builder"]
    builder = sarvam.agents.get(builder_id)
    session = builder.sessions.create(title="Phase 0 structured output")
    add_state_list(state, "session_ids", session.id)
    save_state(state_path, state)
    result["session_id"] = session.id

    initial_prompt = (
        "Create an initial mind map from the attached document. Return a MapPatch with "
        'action="initial", target_node_id=null, root={title, overview}, '
        "target_explanation=null, key_points=[], 3 to 6 top-level children, and 0 to 4 "
        "suggested_questions. Each child needs title, hook, suggested_questions and "
        "source_refs. Use only the attached document and cite it."
    )
    log("structured", "asking for initial MapPatch ...")
    turn = stream_turn(session, initial_prompt)
    details = turn_snapshot(session, turn["response_id"])
    raw_output = details.get("structured_output")
    validation: dict[str, Any] = {"valid": False}
    parsed: MapPatch | None = None
    if raw_output is not None:
        try:
            parsed = MapPatch.model_validate(raw_output)
            validation = {"valid": True, "model_dump": parsed.model_dump(mode="json")}
        except ValidationError as exc:
            validation = {
                "valid": False,
                "errors": [str(e) for e in exc.errors()],
            }
    checks: dict[str, Any] = {}
    if parsed is not None:
        checks = {
            "action_initial": parsed.action == "initial",
            "target_node_id_null": parsed.target_node_id is None,
            "root_present": parsed.root is not None,
            "target_explanation_null": parsed.target_explanation is None,
            "key_points_empty": parsed.key_points == [],
            "children_3_to_6": 3 <= len(parsed.children) <= 6,
            "suggested_questions_0_to_4": len(parsed.suggested_questions) <= 4,
            "children_count": len(parsed.children),
            "child_titles": [c.title for c in parsed.children],
        }
    result["initial"] = {
        "prompt": initial_prompt,
        "answer_text": turn["text"],
        "latency_seconds": turn["latency_seconds"],
        "event_summary": summarize_events(turn["events"]),
        "turn": details,
        "structured_output": raw_output,
        "validation": validation,
        "contract_checks": checks,
        "citations": citation_summary(details.get("output_citations")),
        "output_errors": details.get("output_errors"),
        "output_skipped": details.get("output_skipped"),
        "usage": details.get("usage"),
    }
    log(
        "structured",
        f"initial: valid={validation.get('valid')} "
        f"children={checks.get('children_count')} "
        f"citations={result['initial']['citations']['count']} "
        f"({turn['latency_seconds']}s)",
    )

    # Expand the first child, using the same session.
    expand_result: dict[str, Any] = {}
    if parsed is not None and parsed.children:
        child = parsed.children[0]
        target_id = str(uuid.uuid4())
        expand_prompt = (
            f'Expand the branch titled "{child.title}" (target_node_id="{target_id}"). '
            "Return a MapPatch with action=\"expand\", target_node_id equal to that ID, "
            "root=null, a 2-3 sentence target_explanation, 0 to 5 key_points, 0 to 5 "
            "direct children only (no grandchildren), and 0 to 4 suggested_questions. "
            "Use the attached document and cite it."
        )
        log("structured", "asking for expand MapPatch ...")
        turn_e = stream_turn(session, expand_prompt)
        details_e = turn_snapshot(session, turn_e["response_id"])
        raw_e = details_e.get("structured_output")
        validation_e: dict[str, Any] = {"valid": False}
        parsed_e: MapPatch | None = None
        if raw_e is not None:
            try:
                parsed_e = MapPatch.model_validate(raw_e)
                validation_e = {"valid": True, "model_dump": parsed_e.model_dump(mode="json")}
            except ValidationError as exc:
                validation_e = {
                    "valid": False,
                    "errors": [str(e) for e in exc.errors()],
                }
        checks_e: dict[str, Any] = {}
        if parsed_e is not None:
            checks_e = {
                "action_expand": parsed_e.action == "expand",
                "target_node_id_matches": parsed_e.target_node_id == target_id,
                "root_null": parsed_e.root is None,
                "target_explanation_present": bool(parsed_e.target_explanation),
                "key_points_0_to_5": len(parsed_e.key_points) <= 5,
                "children_0_to_5": len(parsed_e.children) <= 5,
                "suggested_questions_0_to_4": len(parsed_e.suggested_questions) <= 4,
                "children_count": len(parsed_e.children),
                "child_has_no_children_key": all(
                    "children" not in c.model_dump() for c in parsed_e.children
                ),
            }
        expand_result = {
            "target_node_id": target_id,
            "branch_title": child.title,
            "prompt": expand_prompt,
            "answer_text": turn_e["text"],
            "latency_seconds": turn_e["latency_seconds"],
            "event_summary": summarize_events(turn_e["events"]),
            "turn": details_e,
            "structured_output": raw_e,
            "validation": validation_e,
            "contract_checks": checks_e,
            "citations": citation_summary(details_e.get("output_citations")),
            "output_errors": details_e.get("output_errors"),
            "output_skipped": details_e.get("output_skipped"),
            "usage": details_e.get("usage"),
        }
        log(
            "structured",
            f"expand: valid={validation_e.get('valid')} "
            f"children={checks_e.get('children_count')} "
            f"({turn_e['latency_seconds']}s)",
        )
    else:
        expand_result = {"skipped": "initial map had no children or failed validation"}
    result["expand"] = expand_result
    return result


def section_web_and_hybrid(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    kb_id = state["kb_id"]

    # Web-only builder.
    web_agent = apply_agent(
        sarvam,
        build_builder_spec(WEB_BUILDER_NAME, kb_id=None, web_search=True),
        state,
        state_path,
        "web_builder",
    )
    result["web_builder"] = web_agent
    web_agent_obj = sarvam.agents.get(web_agent["agent_id"])
    web_session = web_agent_obj.sessions.create(title="Phase 0 web builder")
    add_state_list(state, "session_ids", web_session.id)
    save_state(state_path, state)
    result["web_session_id"] = web_session.id

    en_prompt = (
        "Create an initial MapPatch for learning the concept 'photosynthesis'. "
        "Use web search to ground the map. Return 3 to 6 top-level branches with "
        "source_refs pointing to the web URLs you used. Write in English."
    )
    log("web", "asking web builder for English initial map ...")
    turn_en = stream_turn(web_session, en_prompt)
    details_en = turn_snapshot(web_session, turn_en["response_id"])
    raw_en = details_en.get("structured_output")
    parsed_en: MapPatch | None = None
    validation_en: dict[str, Any] = {"valid": False}
    if raw_en is not None:
        try:
            parsed_en = MapPatch.model_validate(raw_en)
            validation_en = {"valid": True, "model_dump": parsed_en.model_dump(mode="json")}
        except ValidationError as exc:
            validation_en = {"valid": False, "errors": [str(e) for e in exc.errors()]}
    result["web_english"] = {
        "prompt": en_prompt,
        "answer_text": turn_en["text"],
        "latency_seconds": turn_en["latency_seconds"],
        "event_summary": summarize_events(turn_en["events"]),
        "turn": details_en,
        "structured_output": raw_en,
        "validation": validation_en,
        "citations": citation_summary(details_en.get("output_citations")),
        "output_errors": details_en.get("output_errors"),
        "output_skipped": details_en.get("output_skipped"),
        "usage": details_en.get("usage"),
    }
    log(
        "web",
        f"English: valid={validation_en.get('valid')} "
        f"citations={result['web_english']['citations']['count']} "
        f"({turn_en['latency_seconds']}s)",
    )

    hi_prompt = (
        "कृपया 'प्रकाश संश्लेषण' (photosynthesis) विषय पर एक प्रारंभिक MapPatch बनाएं। "
        "वेब खोज का उपयोग करें और 3 से 6 शीर्ष-स्तरीय शाखाएँ दें। सभी शीर्षक, overview, "
        "hook और प्रश्न हिंदी में लिखें। source_refs में उपयोग किए गए वेब URL दें।"
    )
    log("web", "asking web builder for Hindi initial map ...")
    turn_hi = stream_turn(web_session, hi_prompt)
    details_hi = turn_snapshot(web_session, turn_hi["response_id"])
    raw_hi = details_hi.get("structured_output")
    parsed_hi: MapPatch | None = None
    validation_hi: dict[str, Any] = {"valid": False}
    if raw_hi is not None:
        try:
            parsed_hi = MapPatch.model_validate(raw_hi)
            validation_hi = {"valid": True, "model_dump": parsed_hi.model_dump(mode="json")}
        except ValidationError as exc:
            validation_hi = {"valid": False, "errors": [str(e) for e in exc.errors()]}
    hi_text = ""
    if parsed_hi is not None:
        hi_text = " ".join(
            [parsed_hi.root.title if parsed_hi.root else "", parsed_hi.root.overview if parsed_hi.root else ""]
            + [c.title + " " + c.hook for c in parsed_hi.children]
        )
    result["web_hindi"] = {
        "prompt": hi_prompt,
        "answer_text": turn_hi["text"],
        "latency_seconds": turn_hi["latency_seconds"],
        "event_summary": summarize_events(turn_hi["events"]),
        "turn": details_hi,
        "structured_output": raw_hi,
        "validation": validation_hi,
        "citations": citation_summary(details_hi.get("output_citations")),
        "output_errors": details_hi.get("output_errors"),
        "output_skipped": details_hi.get("output_skipped"),
        "usage": details_hi.get("usage"),
        "devanagari_ratio": script_ratio(hi_text, DEVANAGARI),
    }
    log(
        "web",
        f"Hindi: valid={validation_hi.get('valid')} "
        f"devanagari={result['web_hindi']['devanagari_ratio']} "
        f"citations={result['web_hindi']['citations']['count']} "
        f"({turn_hi['latency_seconds']}s)",
    )

    # Hybrid builder: KB + web search.
    hybrid_agent = apply_agent(
        sarvam,
        build_builder_spec(HYBRID_BUILDER_NAME, kb_id=kb_id, web_search=True),
        state,
        state_path,
        "hybrid_builder",
        publish_bindings=True,
    )
    result["hybrid_builder"] = hybrid_agent
    hybrid_obj = sarvam.agents.get(hybrid_agent["agent_id"])
    hybrid_session = hybrid_obj.sessions.create(title="Phase 0 hybrid builder")
    add_state_list(state, "session_ids", hybrid_session.id)
    save_state(state_path, state)
    result["hybrid_session_id"] = hybrid_session.id

    hybrid_prompt = (
        "Create an initial MapPatch about the fictional island of Maravela from the "
        "attached document. Use web search to add one branch connecting Maravela to a "
        "real-world topic (for example, island observatories or lighthouses). Include "
        "at least one document source and at least one web source in source_refs. "
        "Return 3 to 6 top-level branches."
    )
    log("hybrid", "asking hybrid builder for initial map ...")
    turn_h = stream_turn(hybrid_session, hybrid_prompt)
    details_h = turn_snapshot(hybrid_session, turn_h["response_id"])
    raw_h = details_h.get("structured_output")
    parsed_h: MapPatch | None = None
    validation_h: dict[str, Any] = {"valid": False}
    if raw_h is not None:
        try:
            parsed_h = MapPatch.model_validate(raw_h)
            validation_h = {"valid": True, "model_dump": parsed_h.model_dump(mode="json")}
        except ValidationError as exc:
            validation_h = {"valid": False, "errors": [str(e) for e in exc.errors()]}
    citations_h = details_h.get("output_citations") or []
    citation_types = sorted(
        {
            str(c.get("type"))
            for c in citations_h
            if isinstance(c, dict) and c.get("type") is not None
        }
    )
    has_document = any(
        isinstance(c, dict)
        and (
            c.get("type") in ("document", "kb", "knowledge_base")
            or c.get("filename")
            or "sample_a" in json.dumps(c).lower()
        )
        for c in citations_h
    )
    has_web = any(
        isinstance(c, dict)
        and (c.get("type") == "web" or str(c.get("url", "")).startswith("http"))
        for c in citations_h
    )
    result["hybrid"] = {
        "prompt": hybrid_prompt,
        "answer_text": turn_h["text"],
        "latency_seconds": turn_h["latency_seconds"],
        "event_summary": summarize_events(turn_h["events"]),
        "turn": details_h,
        "structured_output": raw_h,
        "validation": validation_h,
        "citations": citation_summary(citations_h),
        "citation_types": citation_types,
        "has_document_citation": has_document,
        "has_web_citation": has_web,
        "output_errors": details_h.get("output_errors"),
        "output_skipped": details_h.get("output_skipped"),
        "usage": details_h.get("usage"),
    }
    log(
        "hybrid",
        f"valid={validation_h.get('valid')} types={citation_types} "
        f"doc={has_document} web={has_web} ({turn_h['latency_seconds']}s)",
    )
    return result


def section_tutor_streaming(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    tutor_id = state["agents"]["tutor"]
    tutor = sarvam.agents.get(tutor_id)
    session = tutor.sessions.create(title="Phase 0 tutor streaming")
    add_state_list(state, "session_ids", session.id)
    save_state(state_path, state)
    result["session_id"] = session.id

    prompt = (
        "In two sentences, explain what the attached document says about Maravela. "
        "Cite the document filename."
    )
    log("tutor", "streaming English tutor turn ...")
    turn = stream_turn(session, prompt)
    details = turn_snapshot(session, turn["response_id"])
    history = session_history_snapshot(session)
    citation_events = [
        event
        for event in turn["events"]
        if "citation" in str(event.get("type", "")).lower()
        or event.get("type") in ("data-output", "data-output-error")
    ]
    result["english"] = {
        "prompt": prompt,
        "answer": turn["text"],
        "latency_seconds": turn["latency_seconds"],
        "event_summary": summarize_events(turn["events"]),
        "citation_events": truncate(citation_events, 1000),
        "turn": details,
        "citations": citation_summary(details.get("output_citations")),
        "history": history,
        "citations_in_stream": bool(citation_events),
        "citations_in_turn": bool(details.get("output_citations")),
    }
    log(
        "tutor",
        f"English: events={result['english']['event_summary']['counts']} "
        f"citations_in_stream={result['english']['citations_in_stream']} "
        f"citations_in_turn={result['english']['citations_in_turn']} "
        f"({turn['latency_seconds']}s)",
    )

    hi_prompt = (
        "कृपया हिंदी में दो वाक्यों में बताएं कि संलग्न दस्तावेज़ मरावेला के बारे में क्या "
        "कहता है। दस्तावेज़ का नाम उद्धृत करें।"
    )
    log("tutor", "streaming Hindi tutor turn ...")
    turn_hi = stream_turn(session, hi_prompt)
    details_hi = turn_snapshot(session, turn_hi["response_id"])
    result["hindi"] = {
        "prompt": hi_prompt,
        "answer": turn_hi["text"],
        "latency_seconds": turn_hi["latency_seconds"],
        "event_summary": summarize_events(turn_hi["events"]),
        "turn": details_hi,
        "citations": citation_summary(details_hi.get("output_citations")),
        "devanagari_ratio": script_ratio(turn_hi["text"], DEVANAGARI),
    }
    log(
        "tutor",
        f"Hindi: devanagari={result['hindi']['devanagari_ratio']} "
        f"({turn_hi['latency_seconds']}s)",
    )

    ta_prompt = (
        "தயவுசெய்து இணைக்கப்பட்ட ஆவணம் மராவேலாவைப் பற்றி என்ன கூறுகிறது என்பதை "
        "தமிழில் இரண்டு வாக்கியங்களில் விளக்குங்கள். ஆவணத்தின் பெயரை மேற்கோள் காட்டுங்கள்."
    )
    log("tutor", "streaming Tamil tutor turn ...")
    turn_ta = stream_turn(session, ta_prompt)
    details_ta = turn_snapshot(session, turn_ta["response_id"])
    result["tamil"] = {
        "prompt": ta_prompt,
        "answer": turn_ta["text"],
        "latency_seconds": turn_ta["latency_seconds"],
        "event_summary": summarize_events(turn_ta["events"]),
        "turn": details_ta,
        "citations": citation_summary(details_ta.get("output_citations")),
        "tamil_ratio": script_ratio(turn_ta["text"], TAMIL),
    }
    log(
        "tutor",
        f"Tamil: tamil_ratio={result['tamil']['tamil_ratio']} "
        f"({turn_ta['latency_seconds']}s)",
    )
    return result


def tts_call(
    client: SarvamAI,
    *,
    text: str,
    language_code: str,
    speaker: str,
    artifact_dir: Path,
    filename: str,
) -> dict[str, Any]:
    request = {
        "text": text,
        "language_code": language_code,
        "speaker": speaker,
        "model": "bulbul:v4-flash",
        "output_audio_codec": "wav",
        "speech_sample_rate": 22050,
    }
    out: dict[str, Any] = {"request": request}
    try:
        with timed() as elapsed:
            response = client.text_to_speech.convert(**request)
        out["latency_seconds"] = elapsed["seconds"]
        out["request_id"] = getattr(response, "request_id", None)
        audios = getattr(response, "audios", None) or []
        out["audios_count"] = len(audios)
        out["base64_lengths"] = [len(a) for a in audios]
        if audios:
            raw = base64.b64decode(audios[0])
            out["decoded_bytes"] = len(raw)
            out["wav_header"] = raw[:4] == b"RIFF"
            path = write_artifact(artifact_dir, filename, raw)
            out["artifact_path"] = str(path)
        out["ok"] = bool(audios)
    except Exception as exc:
        out["ok"] = False
        out["error"] = error_info(exc, "")
    return out


def stt_call(
    client: SarvamAI,
    *,
    path: Path,
    language_code: str = "unknown",
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "request": {
            "file": str(path),
            "model": "saaras:v4",
            "mode": "transcribe",
            "language_code": language_code,
        }
    }
    try:
        with path.open("rb") as handle:
            with timed() as elapsed:
                response = client.speech_to_text.transcribe(
                    file=handle,
                    model="saaras:v4",
                    mode="transcribe",
                    language_code=language_code,
                )
        out["latency_seconds"] = elapsed["seconds"]
        out["request_id"] = getattr(response, "request_id", None)
        out["transcript"] = getattr(response, "transcript", None)
        out["language_code"] = getattr(response, "language_code", None)
        out["language_probability"] = getattr(response, "language_probability", None)
        out["response_fields"] = sorted(response.model_dump().keys())
        out["ok"] = True
    except Exception as exc:
        out["ok"] = False
        out["error"] = error_info(exc, "")
    return out


def section_voice(
    client: SarvamAI,
    artifact_dir: Path,
    *,
    audio_wav: str | None,
    audio_webm: str | None,
) -> dict[str, Any]:
    result: dict[str, Any] = {}

    # English and Hindi TTS.
    log("voice", "testing TTS English ...")
    tts_en = tts_call(
        client,
        text="Anveshan is a learning workspace that helps you read more books and remember what you read.",
        language_code="en-IN",
        speaker="aparna_en_edtech",
        artifact_dir=artifact_dir,
        filename="tts_en.wav",
    )
    result["tts_english"] = tts_en
    log("voice", f"TTS English ok={tts_en.get('ok')} ({tts_en.get('latency_seconds')}s)")

    log("voice", "testing TTS Hindi ...")
    tts_hi = tts_call(
        client,
        text="अन्वेषण एक सीखने का स्थान है जो आपको अधिक किताबें पढ़ने और याद रखने में मदद करता है।",
        language_code="hi-IN",
        speaker="ishita_hi_edtech",
        artifact_dir=artifact_dir,
        filename="tts_hi.wav",
    )
    result["tts_hindi"] = tts_hi
    log("voice", f"TTS Hindi ok={tts_hi.get('ok')} ({tts_hi.get('latency_seconds')}s)")

    # STT WAV: use provided sample, else the English TTS output.
    wav_path: Path | None = None
    if audio_wav:
        wav_path = Path(audio_wav)
    elif tts_en.get("ok") and tts_en.get("artifact_path"):
        wav_path = Path(tts_en["artifact_path"])
    if wav_path and wav_path.exists():
        log("voice", f"testing STT WAV {wav_path.name} ...")
        result["stt_wav"] = stt_call(client, path=wav_path, language_code="unknown")
        log(
            "voice",
            f"STT WAV ok={result['stt_wav'].get('ok')} "
            f"lang={result['stt_wav'].get('language_code')} "
            f"({result['stt_wav'].get('latency_seconds')}s)",
        )
        if tts_hi.get("ok") and tts_hi.get("artifact_path"):
            hi_path = Path(tts_hi["artifact_path"])
            log("voice", f"testing STT Hindi WAV {hi_path.name} ...")
            result["stt_wav_hindi"] = stt_call(client, path=hi_path, language_code="unknown")
            log(
                "voice",
                f"STT Hindi WAV ok={result['stt_wav_hindi'].get('ok')} "
                f"lang={result['stt_wav_hindi'].get('language_code')} "
                f"({result['stt_wav_hindi'].get('latency_seconds')}s)",
            )
    else:
        result["stt_wav"] = {"skipped": "no WAV sample and TTS did not produce one"}

    # STT WebM: use provided sample, else convert the WAV with ffmpeg.
    webm_path: Path | None = None
    if audio_webm:
        webm_path = Path(audio_webm)
    elif wav_path and wav_path.exists() and shutil.which("ffmpeg"):
        webm_path = artifact_dir / "sample.webm"
        try:
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(wav_path),
                    "-c:a",
                    "libopus",
                    "-b:a",
                    "32k",
                    "-ar",
                    "48000",
                    "-ac",
                    "1",
                    str(webm_path),
                ],
                check=True,
                capture_output=True,
                text=True,
            )
            result["webm_conversion"] = {
                "ok": True,
                "path": str(webm_path),
                "bytes": webm_path.stat().st_size,
            }
        except Exception as exc:
            result["webm_conversion"] = {"ok": False, "error": error_info(exc, "")}
            webm_path = None
    else:
        result["webm_conversion"] = {
            "skipped": "no WebM sample and ffmpeg not available or no WAV"
        }
    if webm_path and webm_path.exists():
        log("voice", f"testing STT WebM {webm_path.name} ...")
        result["stt_webm"] = stt_call(client, path=webm_path, language_code="unknown")
        log(
            "voice",
            f"STT WebM ok={result['stt_webm'].get('ok')} "
            f"lang={result['stt_webm'].get('language_code')} "
            f"({result['stt_webm'].get('latency_seconds')}s)",
        )
    else:
        result["stt_webm"] = {"skipped": "no WebM sample available"}

    # Test candidate default speakers for all 11 languages.
    log("voice", "testing default speakers for 11 languages ...")
    speaker_results: dict[str, Any] = {}
    for language_code, candidates in DEFAULT_SPEAKERS.items():
        text = LANGUAGE_SAMPLES[language_code]
        attempts = []
        chosen = None
        for speaker in candidates:
            attempt = tts_call(
                client,
                text=text,
                language_code=language_code,
                speaker=speaker,
                artifact_dir=artifact_dir,
                filename=f"tts_{language_code.replace('-', '_')}_{speaker}.wav",
            )
            attempts.append({"speaker": speaker, **attempt})
            if attempt.get("ok"):
                chosen = speaker
                break
        speaker_results[language_code] = {
            "chosen_speaker": chosen,
            "attempts": attempts,
        }
        log(
            "voice",
            f"{language_code}: chosen={chosen} attempts={len(attempts)}",
        )
    result["speaker_mapping"] = speaker_results
    result["default_speakers"] = {
        code: info.get("chosen_speaker")
        for code, info in speaker_results.items()
        if info.get("chosen_speaker")
    }
    return result


# ---------------------------------------------------------------------------
# Cleanup
# ---------------------------------------------------------------------------


def cleanup_state(
    sarvam: SarvamManagedAgents,
    state: dict[str, Any],
    state_path: Path,
    secret: str,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "sessions": [],
        "agents": [],
        "knowledge_base": None,
    }
    for session_id in list(state.get("session_ids", [])):
        try:
            sarvam.agents.sessions.delete(session_id)
            result["sessions"].append({"id": session_id, "deleted": True})
        except Exception as exc:
            result["sessions"].append(
                {"id": session_id, "deleted": False, "error": error_info(exc, secret)}
            )
    for role, agent_id in list(state.get("agents", {}).items()):
        try:
            sarvam.agents.delete(agent_id)
            result["agents"].append(
                {"role": role, "id": agent_id, "deleted": True}
            )
        except Exception as exc:
            result["agents"].append(
                {
                    "role": role,
                    "id": agent_id,
                    "deleted": False,
                    "error": error_info(exc, secret),
                }
            )
    kb_id = state.get("kb_id")
    if kb_id:
        try:
            sarvam.knowledge_bases.delete(kb_id)
            result["knowledge_base"] = {"id": kb_id, "deleted": True}
        except Exception as exc:
            result["knowledge_base"] = {
                "id": kb_id,
                "deleted": False,
                "error": error_info(exc, secret),
            }
    all_ok = (
        all(item.get("deleted") for item in result["sessions"])
        and all(item.get("deleted") for item in result["agents"])
        and (
            result["knowledge_base"] is None
            or bool(result["knowledge_base"].get("deleted"))
        )
    )
    result["all_deleted"] = all_ok
    if all_ok and state_path.exists():
        state_path.unlink()
    return result


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def dry_run() -> int:
    schema = output_schema(MapPatch)
    builder_spec = build_builder_spec(BUILDER_NAME, kb_id="kb-placeholder", web_search=False)
    tutor_spec = build_tutor_spec(TUTOR_NAME, kb_id="kb-placeholder")
    web_spec = build_builder_spec(WEB_BUILDER_NAME, kb_id=None, web_search=True)
    hybrid_spec = build_builder_spec(
        HYBRID_BUILDER_NAME, kb_id="kb-placeholder", web_search=True
    )
    print(
        json.dumps(
            {
                "dry_run": True,
                "model": MODEL,
                "fallback_model": FALLBACK_MODEL,
                "map_patch_schema_bytes": len(
                    json.dumps(schema, separators=(",", ":"), ensure_ascii=False).encode(
                        "utf-8"
                    )
                ),
                "map_patch_schema_keys": sorted(schema.keys()),
                "builder_settings": builder_spec.to_settings(),
                "tutor_settings": tutor_spec.to_settings(),
                "web_builder_settings": web_spec.to_settings(),
                "hybrid_builder_settings": hybrid_spec.to_settings(),
                "default_speakers": DEFAULT_SPEAKERS,
                "languages": list(LANGUAGE_SAMPLES.keys()),
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Anveshan Phase 0 Sarvam spike")
    parser.add_argument(
        "--cleanup",
        action="store_true",
        help="Delete resources recorded in the state file and exit.",
    )
    parser.add_argument(
        "--keep",
        action="store_true",
        help="Do not clean up resources at the end (use --cleanup later).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate the script and print the planned specs without calling Sarvam.",
    )
    parser.add_argument(
        "--state-file",
        default=str(DEFAULT_STATE_FILE),
        help=f"State file for cleanup (default: {DEFAULT_STATE_FILE})",
    )
    parser.add_argument(
        "--output",
        default=str(DEFAULT_OUTPUT_FILE),
        help=f"JSON results output (default: {DEFAULT_OUTPUT_FILE})",
    )
    parser.add_argument(
        "--artifact-dir",
        default=str(DEFAULT_ARTIFACT_DIR),
        help=f"Directory for generated sample docs/audio (default: {DEFAULT_ARTIFACT_DIR})",
    )
    parser.add_argument("--doc-a", help="Sample document A (PDF or TXT)")
    parser.add_argument("--doc-b", help="Sample document B (PDF or TXT)")
    parser.add_argument("--audio-wav", help="Sample WAV audio for STT")
    parser.add_argument("--audio-webm", help="Sample WebM/Opus audio for STT")
    parser.add_argument(
        "--question-a",
        default=None,
        help="Question answerable only from document A",
    )
    parser.add_argument(
        "--question-b",
        default=None,
        help="Question answerable only from document B",
    )
    parser.add_argument(
        "--expect-a",
        action="append",
        default=None,
        help="Expected substring in answer A (repeatable)",
    )
    parser.add_argument(
        "--expect-b",
        action="append",
        default=None,
        help="Expected substring in answer B (repeatable)",
    )
    parser.add_argument(
        "--skip-web",
        action="store_true",
        help="Skip web-only and hybrid builder tests",
    )
    parser.add_argument(
        "--skip-voice",
        action="store_true",
        help="Skip STT/TTS tests",
    )
    args = parser.parse_args(argv)

    if args.dry_run:
        return dry_run()

    key = load_key()
    if not key:
        print(
            "ERROR: SARVAM_API_KEY is not set. Put it in the environment or a local .env "
            "file (never commit it).",
            file=sys.stderr,
        )
        return 2

    state_path = Path(args.state_file)
    output_path = Path(args.output)
    artifact_dir = Path(args.artifact_dir)
    state = load_state(state_path)

    with SarvamManagedAgents(api_key=key) as sarvam:
        if args.cleanup:
            cleanup = cleanup_state(sarvam, state, state_path, key)
            print(json.dumps(redact(cleanup, key), indent=2, ensure_ascii=False))
            return 0

        results: dict[str, Any] = {
            "started_at": now_iso(),
            "model": MODEL,
            "fallback_model": FALLBACK_MODEL,
            "sarvam_managed_agents_version": _package_version("sarvam-managed-agents"),
            "sarvamai_version": _package_version("sarvamai"),
            "python": sys.version,
        }
        doc_a_path, doc_b_path, generated = ensure_sample_docs(
            artifact_dir, args.doc_a, args.doc_b
        )
        results["documents"] = {
            "doc_a": str(doc_a_path),
            "doc_b": str(doc_b_path),
            "generated": generated,
        }

        if generated:
            question_a = args.question_a or (
                "According to the attached document, what is the capital of Maravela "
                "and who founded the Maravela Observatory? Cite the document."
            )
            question_b = args.question_b or (
                "According to the attached documents, what is the fictional city of "
                "Nandipur famous for and when did the Nandipur Museum open? Cite the "
                "document."
            )
            expect_a = args.expect_a or ["Port Surya", "Leela Rao"]
            expect_b = args.expect_b or ["blue pottery", "2004", "Amber Compass"]
        else:
            question_a = args.question_a or (
                "What is this document about? Answer in two sentences and cite the "
                "document filename."
            )
            question_b = args.question_b or (
                "What is the second document about? Answer in two sentences and cite "
                "the document filename."
            )
            expect_a = args.expect_a or []
            expect_b = args.expect_b or []

        def run_section(name: str, fn: Any) -> None:
            try:
                results[name] = fn()
            except Exception as exc:
                results[name] = {"error": error_info(exc, key)}
                log(name, f"failed: {type(exc).__name__}: {redact(str(exc), key)}")

        run_section(
            "kb_and_agents",
            lambda: section_kb_and_agents(
                sarvam,
                state,
                state_path,
                doc_a_path,
                doc_b_path,
                artifact_dir,
                question_a,
            ),
        )
        run_section(
            "critical_kb_add",
            lambda: section_critical_kb_add(
                sarvam,
                state,
                state_path,
                doc_b_path,
                question_a=question_a,
                question_b=question_b,
                expect_a=expect_a,
                expect_b=expect_b,
                doc_a_name=doc_a_path.name,
                doc_b_name=doc_b_path.name,
            ),
        )
        run_section(
            "structured_output",
            lambda: section_structured_output(sarvam, state, state_path),
        )
        if not args.skip_web:
            run_section(
                "web_and_hybrid",
                lambda: section_web_and_hybrid(sarvam, state, state_path),
            )
        else:
            results["web_and_hybrid"] = {"skipped": True}
        run_section(
            "tutor_streaming",
            lambda: section_tutor_streaming(sarvam, state, state_path),
        )

        if not args.skip_voice:
            try:
                voice_client = SarvamAI(api_subscription_key=key, timeout=120)
                results["voice"] = section_voice(
                    voice_client,
                    artifact_dir,
                    audio_wav=args.audio_wav,
                    audio_webm=args.audio_webm,
                )
            except Exception as exc:
                results["voice"] = {"fatal_error": error_info(exc, key)}
                log("voice", f"fatal: {type(exc).__name__}: {redact(str(exc), key)}")
        else:
            results["voice"] = {"skipped": True}

        if not args.keep:
            results["cleanup"] = cleanup_state(sarvam, state, state_path, key)
        else:
            results["cleanup"] = {"skipped": "--keep"}
            save_state(state_path, state)

        results["finished_at"] = now_iso()
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            json.dumps(redact(json_safe(results), key), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        log("done", f"results written to {output_path}")
        return 0


def _package_version(name: str) -> str | None:
    try:
        import importlib.metadata as metadata

        return metadata.version(name)
    except Exception:
        return None


if __name__ == "__main__":
    raise SystemExit(main())
