# Phase 0 — Sarvam Spike Findings

> Date: 2026-12-25
> Status: **Blocked on live run** — the spike script is implemented and validated offline, but `SARVAM_API_KEY` is not available in the environment or a local `.env` file, so no live Sarvam calls were made. Do not treat the “Expected / static” items below as live-verified.

## Deliverables

- `apps/api/scripts/spike_sarvam.py` — runnable spike script covering KB provisioning, agent deploy, the critical KB file-add test, structured output, web/hybrid builders, tutor streaming, STT/TTS, and cleanup.
- `docs/plan/phase-0-findings.md` — this file.
- `docs/plan/PROGRESS.md` — updated with the blocked status and next step.
- `.gitignore` — prevents `.env`, spike state, results, and generated artifacts from being committed.

## How to run

```bash
# Put SARVAM_API_KEY in the environment or repo-root .env (never commit it).
python apps/api/scripts/spike_sarvam.py

# Keep resources for inspection; clean up later with:
python apps/api/scripts/spike_sarvam.py --keep
python apps/api/scripts/spike_sarvam.py --cleanup

# Offline validation only (no API calls):
python apps/api/scripts/spike_sarvam.py --dry-run
```

Optional inputs:

```bash
python apps/api/scripts/spike_sarvam.py \
  --doc-a path/to/doc-a.pdf \
  --doc-b path/to/doc-b.pdf \
  --audio-wav path/to/sample.wav \
  --audio-webm path/to/sample.webm
```

If documents/audio are omitted, the script generates two small TXT documents with distinct facts and uses TTS output as the STT sample (converting WAV to WebM/Opus with `ffmpeg` when available). Results are written to `apps/api/scripts/spike_results.json`; generated files go to `apps/api/scripts/spike_artifacts/`. Both are gitignored.

The script prints IDs and statuses only and redacts the API key from errors and saved results.

## Environment observed

- Python: 3.14.7
- `sarvam-managed-agents`: 0.2.0
- `sarvamai`: 0.1.52 (latest on PyPI at the time of writing; docs mention 0.1.53 adds type literals for newer Malayalam/Odia/Tamil/Kannada/Telugu speaker IDs, but runtime accepts the string IDs)
- `ffmpeg`: available (9.0.2-full_build)
- `SARVAM_API_KEY`: **not set** in the shell, Windows user/machine environment, or a repo `.env`

## Offline validation completed

`python apps/api/scripts/spike_sarvam.py --dry-run` succeeds and confirms:

- The `MapPatch` Pydantic model converts to a server-acceptable `output_schema` via `sarvam_managed_agents._compose.output.output_schema`.
- Generated schema size: **2,186 bytes** (limit: 16 KB).
- Root schema keys: `additionalProperties`, `properties`, `required`, `title`, `type`.
- Builder settings match the plan:
  - model `sarvam-105b`
  - reasoning `low`
  - temperature `0.2`
  - `max_output_tokens` `4000`
  - limits `max_turns=8`, `max_tool_calls_per_turn=8`, `max_tokens_per_turn=40000`
  - all built-in tools off (`tools=[]`)
  - `output_schema` = `MapPatch`
- Tutor settings match the plan:
  - model `sarvam-105b`
  - reasoning `low`
  - temperature `0.4`
  - `max_output_tokens` `2000`
  - limits `max_turns=6`, `max_tool_calls_per_turn=6`, `max_tokens_per_turn=30000`
  - all built-in tools off
- Web builder settings: same as builder, `tools=[WebSearchTool()]`, no KB.
- Hybrid builder settings: same as builder, `tools=[WebSearchTool()]`, KB attached.
- Candidate default speakers for all 11 languages are defined and will be tested live.

## Static findings from official docs and SDK source

These are **expected behaviors / payload shapes** from the official Sarvam docs and the installed SDK source. They are not live-verified yet. The live run must confirm or correct them.

### 1. Managed Agents provisioning and versions

- Client: `SarvamManagedAgents(api_key=...)`; default base URL `https://chat.sarvam.ai` (overridable with `SARVAM_MANAGED_AGENTS_BASE_URL`).
- `AgentSpec` + `sarvam.agents.apply(spec, publish_bindings=True)` creates/updates the agent, saves a version, and makes it live. `ApplyResult` has `agent_id`, `action` (`created`/`updated`/`unchanged`), `version`, `published`, `attached`, `detached`, and `agent`.
- `AgentSpec(tools=[])` turns **all** built-in tools off. `AgentSpec(tools=[WebSearchTool()])` turns on only web search and turns the rest off.
- `AgentSpec(output_type=MapPatch)` converts the Pydantic model to `output_schema` with `$defs` inlined. The server accepts only a restricted JSON Schema keyword set (no `$ref`, `pattern`, `uniqueItems`, etc.); our generated schema passes the SDK's local checks.
- `sarvam-105b` supports reasoning levels `none`, `low`, `medium`, `high`, `max`; max output tokens platform cap is 16,384; context window 128,000. The plan's 4,000/2,000 output limits are within range.
- The default model if omitted is `deepseekv4.1-flash-1017`; the plan explicitly sets `sarvam-105b`.
- Agent names must match `^[a-z0-9][a-z0-9-]{0,63}$`. Spike names: `anveshan-spike-builder`, `anveshan-spike-tutor`, `anveshan-spike-web-builder`, `anveshan-spike-hybrid-builder`.
- KB attach changes the agent **draft**; it requires saving a version and deploying. `apply(..., publish_bindings=True)` publishes the KB to the workspace audience before binding it.
- API sessions are pinned to the agent version live at their first turn. A new deploy/rollback reaches **new sessions only**; a turn naming a different version fails with `409 AGENT_VERSION_PINNED`. This is why the fallback for the critical test is “redeploy + new session”.

### 2. Knowledge base upload and the critical file-add test

- KB = collection. Create with `sarvam.knowledge_bases.create(name=...)`; returns `CollectionResource` with `id`, `name`, `scope`, etc.
- Upload is three steps: `POST /v1/collections/{id}/files` (filename, sizeBytes, contentHash `sha256:...`, mimeType), PUT bytes to signed URL, `POST .../complete`. The SDK helper `upload_document(kb_id, filename, data, wait=True, client=sarvam)` does all three and polls until `ready` or `failed`.
- `DocumentInfo` fields: `id`, `knowledge_base_id`, `filename`, `status`, `duplicate`, `error`. Statuses observed in docs/SDK: `queued`, `ingesting`, `ready`, `failed`.
- Duplicate bytes return `duplicate: true` and skip upload.
- Search: `sarvam.knowledge_bases.search(query=..., collection_ids=[kb_id], size=5)` returns `PageSearchResult` with `.data` hits (`filename`, `score`, `content`, etc.).
- **Expected (must verify live):** adding a file to an already-attached KB does **not** change either agent's live version and the same tutor session can search the new file after it reaches `ready`. The script records:
  - tutor/builder `live_version` before and after doc B upload,
  - `session.last_agent_version` before and after,
  - whether the same-session answer/citations mention doc B,
  - doc B upload-to-ready seconds and search hits,
  - fallback behavior if the same session does not see doc B (force a new version, deploy, start a new session, ask again).
- **Cleanup caveat (from docs):** sessions created with `end_user_id` cannot be renamed or deleted (404). The critical test intentionally uses `end_user_id="anveshan-spike-user"` to match production shape; the script records cleanup failures instead of hiding them. Other sessions omit `end_user_id` so they can be deleted.

### 3. Structured output and citations

- `output_schema` is stored in agent settings. The server validates the answer; on mismatch it retries once, then fails the turn with `schema_mismatch`.
- Structured answer arrives in stream event `data-output`:
  ```json
  {
    "type": "data-output",
    "data": {
      "output": { ... },
      "citations": [ ... ],
      "skipped": null,
      "mode": "tool_in_loop",
      "note": null
    }
  }
  ```
- Mismatch arrives as `data-output-error` with `errors` and `rawText`.
- After a turn, `session.turns.get(response_id)` returns `ResponseDetail` with:
  - `structured_output` (dict matching schema, or null),
  - `output_citations` (list of citation dicts),
  - `output_errors` (list of `path: message` strings, or null),
  - `output_note` (`oversize_answer_invalid` / `oversize_answer_dropped` / null),
  - `output_skipped` (`limit` / `budget` / `paused` / `suppressed` / null),
  - `usage`, `output` (UIMessage list), `status`.
- Citation entries are documented as having `cite_id`, `type`, `url`, `title` and any other source fields. The script records the exact keys and raw entries for KB, web, and hybrid turns.
- `MapPatch` contract checks in the script:
  - initial: `action="initial"`, `target_node_id=null`, `root` present, `target_explanation=null`, `key_points=[]`, 3–6 children, 0–4 suggested questions.
  - expand: `action="expand"`, `target_node_id` equals requested ID, `root=null`, `target_explanation` present, 0–5 key points, 0–5 children, 0–4 suggested questions, no child has a `children` key.
- The `MapPatch` schema uses `extra="forbid"` and required-but-nullable fields, matching the docs' recommendation. `ChildBranch` has no `children` field, so the schema itself prevents grandchildren.

### 4. Tutor streaming and citations

- Raw stream via `session.turns.stream(input=...)` yields dict events. Documented event types:
  - `start` (`messageId` = turn ID), `text-start`, `text-delta` (`id`, `delta`), `text-end`,
  - `reasoning-delta`, `tool-input-available`, `tool-output-available`, `tool-output-error`,
  - `data-output`, `data-output-error`, `data-turn-limit`, `data-stream-interrupted`, `data-stopped`,
  - `error` (`errorText`), `finish` (`finishReason`, `messageMetadata.usage`).
- `text-delta` events carry the answer text; `finish` ends the turn. Citation data is **not** embedded in the answer text. For structured output it is in `data-output.data.citations`; for normal tutor turns the script checks both the stream and `turns.get(...).output_citations` / message parts to record where citations actually live.
- The script records event type counts, sample payloads, `text-delta` count, `finish` presence, `turns.get` fields, and `session.messages.history()` part types for English, Hindi, and Tamil tutor turns.
- Language quality is measured with a simple script ratio (Devanagari for Hindi, Tamil for Tamil) and the raw answer is saved for review.

### 5. STT (`saaras:v4`)

- REST endpoint: `POST https://api.sarvam.ai/speech-to-text` (multipart), max 30 seconds per request.
- SDK: `SarvamAI(api_subscription_key=...).speech_to_text.transcribe(file=..., model="saaras:v4", mode="transcribe", language_code="unknown")`.
- Response fields: `request_id`, `transcript`, `language_code`, `language_probability` (when auto-detected), optional `words`/`segments`/`timestamps`.
- Docs list supported formats: WAV, MP3, AAC, FLAC, OGG/Opus, M4A/MP4, AIFF, AMR, WMA, **WebM**. Recommended: 16 kHz mono WAV.
- **Expected (must verify live):** browser-style WebM/Opus works directly. If it fails, the script records the error body/status so Phase 1 can decide between browser-side WAV encoding and `ffmpeg`.
- The script tests WAV (English, and Hindi if TTS produced it) and WebM/Opus (provided or converted with `ffmpeg`).

### 6. TTS (`bulbul:v4-flash`)

- REST endpoint: `POST https://api.sarvam.ai/text-to-speech`; response JSON `{request_id, audios: [base64...]}`; default codec WAV; default sample rate 22050 Hz; text limit 2,500 chars on REST.
- SDK: `client.text_to_speech.convert(text=..., language_code=..., speaker=..., model="bulbul:v4-flash", output_audio_codec="wav", speech_sample_rate=22050)`.
- `audios[0]` is base64; decode before writing. The script verifies the decoded bytes start with `RIFF` (WAV header).
- Supported language codes: `en-IN`, `hi-IN`, `bn-IN`, `kn-IN`, `ml-IN`, `ta-IN`, `mr-IN`, `te-IN`, `pa-IN`, `gu-IN`, `od-IN`.
- Speaker IDs are persona IDs `<name>_<language>_<style>`. Odia speaker IDs use the `or` tag while `language_code` is `od-IN`. Default speaker if omitted: `shubh_enhi_ads`.
- Candidate default speakers tested by the script (first working one is recorded):

  | Language | Code | Candidate speakers |
  |---|---|---|
  | English | `en-IN` | `aparna_en_edtech`, `shubh_en_narration`, `simran_en_edtech` |
  | Hindi | `hi-IN` | `ishita_hi_edtech`, `shubh_hi_ecomm`, `roopa_hi_narration` |
  | Bengali | `bn-IN` | `roopa_bn_conversational`, `arnab_bn_conversation` |
  | Kannada | `kn-IN` | `chaitra_kn_narration`, `chetan_kn_conversation` |
  | Malayalam | `ml-IN` | `sreejith_ml_customer`, `shubh_enhi_ads` |
  | Tamil | `ta-IN` | `gokul_ta_narration`, `vijay_ta_narration` |
  | Marathi | `mr-IN` | `mrunal_mr_narration`, `neha_mr_narration` |
  | Telugu | `te-IN` | `kavitha_te_narration`, `tarun_te_narration` |
  | Punjabi | `pa-IN` | `harpreet_pa_narration`, `anand_pa_customer` |
  | Gujarati | `gu-IN` | `pooja_gu_conversational`, `bhavik_gu_conversation` |
  | Odia | `od-IN` | `ipsita_or_customer`, `shubh_enhi_ads` |

- **Expected (must verify live):** English and Hindi TTS work; the 11-language mapping above works or the script records the API's 400 error listing valid speakers so the mapping can be corrected.

## Live results

**Not run.** `SARVAM_API_KEY` was not available. The following acceptance criteria remain pending:

| Acceptance criterion | Status |
|---|---|
| Critical KB file-add test has a clear result | **Pending live run** |
| `MapPatch` structured output works with `sarvam-105b` or fallback documented | **Pending live run** (schema validated offline; model reliability unknown) |
| KB and web citation shapes recorded | **Pending live run** (expected shape documented above) |
| STT works with at least WAV; WebM behavior documented | **Pending live run** (docs say WebM supported) |
| TTS works for English and Hindi; 11-language speaker mapping recorded | **Pending live run** (candidate mapping above) |
| `phase-0-findings.md` has enough detail for Phase 1 without guessing | **Partial** — static SDK/docs detail is here; live payloads/timings are missing |
| `PROGRESS.md` updated | **Done** |

## Decisions and plan changes

No locked decisions were changed because no live behavior was observed. Pending live results may change:

- builder/tutor model choice (if `sarvam-105b` structured output is unreliable, fallback is `deepseekv4.1-flash-1017`),
- KB file-add behavior and whether `add_document` needs a redeploy/new-session flow,
- STT audio format decision (WebM direct vs WAV conversion),
- TTS default speaker mapping,
- agent settings/limits if the API rejects any planned values.

## Handoff notes for Phase 1 (until live run completes)

- The Sarvam wrapper should follow the SDK shapes above, but **re-run Phase 0 first** and update this file with live results before locking the wrapper.
- Use `AgentSpec` + `apply` for provisioning; `tools=[]` for no built-ins, `tools=[WebSearchTool()]` for web search only; `publish_bindings=True` when attaching a KB.
- Use `output_type=MapPatch` (Pydantic) for the builder; read `ResponseDetail.structured_output`, `output_citations`, `output_errors`, `output_skipped`, `output_note`, and `usage` after each turn.
- For tutor streaming, consume `session.turns.stream(input=...)`; `text-delta` carries text, `finish` ends the turn. Fetch `turns.get(response_id)` after finish for citations/output metadata if they are not in the stream.
- Sessions are version-pinned. Adding a file to an attached KB is expected not to require a new version/session; if live results contradict that, the fallback is: save/deploy a new version, start a new session, seed it with a compact summary, and show a notice.
- `sessions.create(end_user_id=...)` matches production auth shape, but end-user sessions cannot be deleted via the API; plan cleanup/retention accordingly.
- `sarvamai` 0.1.52 does not include type literals for the newest Malayalam/Odia/Tamil/Kannada/Telugu speaker IDs; pass the string IDs at runtime and upgrade to 0.1.53+ when available.
- The spike script's `--cleanup` flag deletes sessions, agents, and the KB recorded in `apps/api/scripts/.spike_state.json`. If cleanup partially fails, the state file is kept so cleanup can be retried.
