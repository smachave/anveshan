# Phase 0 — Sarvam Spike

## Goal

Verify the Sarvam Managed Agents, Knowledge Base, structured output, web search, citation, STT, and TTS behaviors that the rest of the plan depends on. This phase is a throwaway spike, not production app code.

Run this phase in its own session. Its findings may change later phases.

## Prerequisites

- `SARVAM_API_KEY` available in the environment or a local `.env` file. Never commit it.
- Python 3.12+ available.
- A small sample document (PDF or TXT) and a second small sample document.
- A short audio sample for STT (WAV, and if possible a browser-style WebM/Opus file).
- Access to the Sarvam dashboard for checking agents, KBs, and usage.

## Deliverables

- `apps/api/scripts/spike_sarvam.py` — a runnable spike script.
- `docs/plan/phase-0-findings.md` — recorded results, payload shapes, timings, and decisions.
- Updated `PROGRESS.md` with the outcome and any plan changes.

## Tasks

### 1. Set up the spike script

- Create a minimal Python script using the official `sarvam-managed-agents` package and `sarvamai` for STT/TTS.
- Read the key from `SARVAM_API_KEY`.
- Print IDs and statuses, never the API key.
- Clean up created agents, KBs, and sessions at the end, or provide a `--cleanup` flag.

### 2. Knowledge base and agent provisioning

1. Create a knowledge base named `anveshan-spike`.
2. Upload sample document A and wait until its status is `ready`.
3. Create a `builder` agent:
   - model `sarvam-105b`
   - `output_schema` = the `MapPatch` schema from `00-overview.md`
   - KB attached
   - `web_search` off
   - all other built-in tools off
4. Create a `tutor` agent:
   - model `sarvam-105b`
   - KB attached
   - `web_search` off
   - all other built-in tools off
5. Save a version and deploy both agents.
6. Record the agent IDs, live versions, and time taken.

### 3. Critical test — add a file to an attached KB

This is the most important test in Phase 0.

1. Start a tutor session for the workspace.
2. Ask a question whose answer is in document A. Record the answer and citations.
3. Upload sample document B to the **same** knowledge base. Wait until `ready`.
4. Check whether either agent’s live version changed.
5. Ask a question whose answer is only in document B **in the same tutor session**, without redeploying.
6. Record:
   - Did the agent see document B?
   - Did the agent version change?
   - Did the session continue?
   - How long did document B take to become searchable?

Expected: the agent sees document B without a version change or session reset. If it does not, record the exact behavior and test the fallback:

- save a new agent version and deploy,
- start a new tutor session,
- ask about document B again.

The fallback becomes the `add_document` flow in Phase 1/3.

### 4. Structured output and citations

1. Create a fresh builder session.
2. Ask for an initial map from the KB using the `MapPatch` schema.
3. Record:
   - `structured_output` shape and whether it validates against the Pydantic model.
   - `output_citations` shape for KB sources.
   - `output_errors`, `output_skipped`, and usage metadata.
   - Latency.
4. Test an expand action on one branch. Confirm the model returns only direct children.
5. Test with a web-enabled builder:
   - Create a builder with `web_search` on and no KB.
   - Ask for an initial map for a concept in English and in Hindi or Tamil.
   - Record web citation shape, latency, and language quality.
6. Test a hybrid builder:
   - KB attached and `web_search` on.
   - Confirm the model can use both and that citations distinguish document vs web sources.

### 5. Tutor streaming and citations

1. Stream a tutor turn and record the event types received.
2. Confirm how `text-delta`, `finish`, and any citation data arrive.
3. If citations are not in the stream, fetch the turn after `finish` and record where they live.
4. Test a tutor response in Hindi or Tamil.

### 6. STT and TTS

1. Test `saaras:v4` with a WAV file. Record the request shape, response fields, and detected language.
2. Test `saaras:v4` with a browser-style WebM/Opus file. If it fails, record the error. This decides whether we need browser-side WAV encoding or `ffmpeg`.
3. Test `bulbul:v4-flash` for English and Hindi. Record:
   - speaker IDs that work,
   - language codes,
   - audio format and how the base64 audio is returned,
   - latency.
4. Pick default speakers for the 11-language set. Store them in `phase-0-findings.md`.

### 7. Cleanup and limits

1. Delete the test agents and knowledge base.
2. Record any cleanup issues.
3. Record observed limits or errors:
   - agent creation/deploy latency,
   - KB upload latency,
   - structured output schema issues,
   - rate limits or credit errors.

## Acceptance criteria

- The critical KB file-add test has a clear result: either “same session sees new file” or “requires redeploy/new session”.
- `MapPatch` structured output works with `sarvam-105b`, or the fallback to `deepseekv4.1-flash-1017` is documented.
- KB and web citation shapes are recorded.
- STT works with at least WAV; WebM behavior is documented.
- TTS works for English and Hindi; default speaker mapping for the 11 languages is recorded.
- `phase-0-findings.md` contains enough detail for Phase 1 to implement the Sarvam wrapper without guessing.
- `PROGRESS.md` is updated.

## Handoff notes

Update `00-overview.md` if any of these change:

- builder/tutor model choice,
- KB file-add behavior,
- session reset flow,
- STT audio format decision,
- TTS speaker mapping,
- agent settings or limits.

Do not build the app in this phase. Keep the spike script small and disposable.
