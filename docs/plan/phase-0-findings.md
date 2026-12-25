# Phase 0 — Sarvam Spike Findings

> Date: 2026-12-25
> Status: **Complete** — live run finished 2026-12-25; all created resources were deleted.

## Outcome summary

- **Critical KB file-add test: PASS.** Adding document B to the already-attached KB did not change either agent's live version or reset the tutor session. The same session answered a document-B question correctly once the file was `ready` (~2.7s for a small TXT). No fallback redeploy/new session was needed.
- **Builder model: use `deepseekv4.1-flash-1017`.** `sarvam-105b` returned string `"null"` for nullable `MapPatch` fields and failed the expand turn with a schema validation error/retry loop that hit `max_tokens_per_turn`. `deepseekv4.1-flash-1017` passed both initial and expand with real JSON `null` values.
- **Tutor model: keep `sarvam-105b`.** Streaming, KB grounding, and English/Hindi/Tamil answers worked. It sometimes appends an English meta sentence after Hindi/Tamil answers; prompt it to respond only in the target language.
- **Citations:** citations arrive in `data-citations` stream events (and sometimes `data-output.data.citations` for structured KB turns). `turns.get().output_citations` is not populated for non-structured tutor turns. Tutor text includes `[cite:<id>]` markers.
- **STT:** `saaras:v4` accepted both WAV and browser-style WebM/Opus directly. No browser-side WAV encoding or `ffmpeg` is needed.
- **TTS:** `bulbul:v4-flash` worked for English and Hindi, and all 11 default speakers worked on the first attempt.
- **Cleanup:** all 5 sessions, 4 agents, and the KB were deleted successfully (`all_deleted: true`), including the session created with `end_user_id`.

## Deliverables

- `apps/api/scripts/spike_sarvam.py` — runnable spike script covering KB provisioning, agent deploy, the critical KB file-add test, structured output, web/hybrid builders, tutor streaming, STT/TTS, and cleanup.
- `docs/plan/phase-0-findings.md` — this file.
- `docs/plan/PROGRESS.md` — updated with the outcome and next step.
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

The live run wrote `apps/api/scripts/spike_results.json` and generated audio/docs under `apps/api/scripts/spike_artifacts/`; both are gitignored. The script prints IDs/statuses only and redacts the API key.

## Live run environment

- Python: 3.14.7
- `sarvam-managed-agents`: 0.2.0
- `sarvamai`: 0.1.52 (runtime accepted the newer Malayalam/Odia/Tamil/Kannada/Telugu speaker IDs even though its type literals do not list them; docs mention 0.1.53 adds the literals)
- `ffmpeg`: 9.0.2-full_build (used only to create the WebM/Opus test file)
- Run window: 2026-12-25T12:36:27Z → 2026-12-25T12:38:26Z (~119s total)
- `SARVAM_API_KEY`: present in repo-root `.env` for the run; never printed or committed

## Live results

### 1. Knowledge base and agent provisioning

| Step | Result | Latency |
|---|---|---|
| Create KB `anveshan-spike` | `scope: user`, id recorded | 0.369s |
| Upload document A (`sample_a.txt`, 255 bytes) | `status: ready`, `duplicate: false` | 2.789s upload→ready |
| Search doc A | 1 hit: `sample_a.txt`, score `0.032786883` | 0.137s |
| Create/deploy builder | `action: created`, version 1, `version_state: live` | 1.596s |
| Create/deploy tutor | `action: created`, version 1, `version_state: live` | 1.549s |

- `apply(..., publish_bindings=True)` published the KB to the workspace audience and attached it to the builder. The tutor attached the already-published KB (`published: []`, `attached: [knowledge_base]`).
- Both agents ended with `scope: workspace`, `deploy_state: deployed`, `live_version: 1`.
- `upload_document` helper worked as documented: init → PUT bytes → complete → poll until `ready`.

### 2. Critical KB file-add test — PASS

Setup: tutor session created with `end_user_id="anveshan-spike-user"`, title `Phase 0 critical KB file-add test`.

| Check | Result |
|---|---|
| Question A (answer only in doc A) | Correct: capital **Port Surya**, observatory founded 1987 by **Dr. Leela Rao**; latency 4.061s |
| Doc B upload to same KB | `status: ready`, `duplicate: false`, 257 bytes; upload→ready **2.741s** |
| Search after doc B ready | Top hit `sample_b.txt` (score `0.032786883`), then `sample_a.txt`; 0.132s |
| Builder live version before/after | 1 → 1 (unchanged) |
| Tutor live version before/after | 1 → 1 (unchanged) |
| Session `last_agent_version` before/after | null → 1 → 1 |
| Same session continued? | Yes, same session id |
| Question B in same session | Correct: Nandipur famous for **blue pottery**, museum opened **2004**; latency 2.807s |
| Same session sees new file? | **Yes** |
| Fallback redeploy/new session required? | **No** |

- Question A and B answers both cited the correct document via `[cite:<id>]` markers. The `data-citations` event for question B included both `sample_b.txt` and `sample_a.txt` KB citations.
- **Decision:** the `add_document` flow can upload to the existing KB and wait for `ready`; no agent redeploy or tutor session reset is needed for an already-attached KB. Keep the redeploy/new-session fallback for the case where a workspace has no KB yet (e.g., web-only workspace gets its first document, which requires attaching a KB and therefore a new agent version).

### 3. Structured output and citations

#### `sarvam-105b` builder (initial + expand)

- **Initial:** 18.965s, Pydantic validation passed, 4 children, 2 suggested questions, `key_points: []`, root present.
  - **Problem:** nullable fields came back as strings: `"target_node_id": "null"`, `"target_explanation": "null"` instead of JSON `null`. The root overview also ended with a stray `.,`.
  - `data-output` event: `{type: "data-output", id: "output_...", data: {output: {...}, mode: "tool_in_loop", citations: [...]}}`.
  - Citations: 2 `kb-tree` entries in both `data-output.data.citations` and `turns.get().output_citations`:
    ```json
    {
      "cite_id": "1c0f4bc1",
      "type": "kb-tree",
      "collectionId": "01MAPK7S1QWVJRZ9NZR1TT4WRB",
      "path": "sample_a.txt/content.md",
      "anchor": "p1-2",
      "page": 1,
      "label": "content.md"
    }
    ```
  - Usage: input 62,735; cached 51,808; output 6,388; working 18s; webSearchRequests 0.
- **Expand:** 15.681s, **failed**.
  - `structured_output: null`, `output_skipped: "limit"`, `output_errors: null`.
  - `data-output`: `{output: null, skipped: "limit"}`.
  - `data-turn-limit`: `{kind: "tokens", limit: "max_tokens_per_turn", value: 40000}`.
  - The model's answer text said the `final_answer` tool rejected `root: null` with a schema validation error even though the schema allows null. Its reasoning quotes `root: 'null'`, indicating it likely emitted the string `"null"` for `root` (consistent with the initial turn's string `"null"` behavior), then retried until the token limit.
  - Usage: input 58,732; cached 53,888; output 5,418; working 15s; webSearchRequests 0.

#### Fallback `deepseekv4.1-flash-1017` builder (focused follow-up run)

- **Initial:** 11.182s, Pydantic valid, 4 children, real JSON `null` for `target_node_id` and `target_explanation`, no `output_errors`, no `output_skipped`. `turns.get().output_citations` was null; citations were in the `data-citations` event.
- **Expand:** 5.916s, Pydantic valid, `action: "expand"`, `target_node_id` matched the requested UUID, `root: null`, `target_explanation` present, 4 key points, 3 direct children, no `output_errors`, no `output_skipped`. `turns.get().output_citations` was null; citations were in the `data-citations` event.
- **Decision:** builder uses `deepseekv4.1-flash-1017`. `sarvam-105b` remains the tutor model.

#### Web-only builder

- **English initial map (photosynthesis):** 16.355s, Pydantic valid, 4 children, `webSearchRequests: 1`.
  - `data-output` had `output` and `mode: "tool_in_loop"` but **no citations**.
  - `data-citations` event had 5 `web` citations:
    ```json
    {
      "cite_id": "ab720646",
      "type": "web",
      "url": "https://www.ncbi.nlm.nih.gov/books/NBK9861/",
      "title": "Photosynthesis - The Cell - NCBI Bookshelf",
      "snippet": "During photosynthesis, energy from sunlight is harvested...",
      "image": "https://www.ncbi.nlm.nih.gov/coreutils/uswds/img/favicons/favicon-57.png"
    }
    ```
    Some web citations also carried `publishedDate` and `favicon`.
  - `turns.get().output_citations` was null. `source_refs` in the structured output contained the web URLs.
- **Hindi initial map (same session):** 8.318s, Pydantic valid, `webSearchRequests: 1`, Devanagari ratio **0.955** (good language quality). Web citations again arrived in `data-citations`, not `data-output`; `turns.get().output_citations` was null.

#### Hybrid builder (KB + web search)

- 9.227s, Pydantic valid, 4 children, `webSearchRequests: 1`.
- Two `data-citations` events arrived:
  1. KB citations (`type: "kb"`, labels `sample_a.txt` and `sample_b.txt`),
  2. KB citations plus web citations (`type: "web"`, `url`, `title`, `snippet`).
- `data-output` had `output` and `mode` but no citations; `turns.get().output_citations` was null.
- `source_refs` in the structured output included both `sample_a.txt` and a web URL, confirming the model used both sources and citations distinguish document vs web via `type`.

#### Citation shapes (live)

| Source | Where it appears | Shape |
|---|---|---|
| KB (tutor / stream) | `data-citations` event, assistant message part | `{cite_id, type: "kb", docId, fileId, collectionId, label, anchor, page}` |
| KB (structured) | `data-output.data.citations`, sometimes `turns.get().output_citations` | `{cite_id, type: "kb-tree", collectionId, path, anchor, page, label}` |
| Web | `data-citations` event, assistant message part | `{cite_id, type: "web", url, title, snippet, publishedDate?, image?, favicon?}` |

- `data-citations` event shape: `{type: "data-citations", id: "citations-<cite_id>", data: {citations: [...]}}`.
- `data-output` event shape: `{type: "data-output", id: "output_<id>", data: {output, mode, citations?}}`; skipped variant `{output: null, skipped: "limit"}`.
- `data-output-error` shape (documented, not hit with fallback): `{type: "data-output-error", data: {errors, rawText, note?}}`.
- `data-turn-limit` shape: `{type: "data-turn-limit", id: "turn_limit_<id>", data: {kind, limit, value}}`.
- `turns.get()` fields: `structured_output`, `output_citations`, `output_errors`, `output_note`, `output_skipped`, `usage`, `output`, `status`.
- **Important:** `turns.get().output_citations` was populated for the KB structured initial turn but null for tutor, web, and hybrid turns. Collect citations from `data-citations` events and `data-output.data.citations` (and message parts) rather than relying on `output_citations` alone.
- **Source ref resolution:** model `source_refs.ref` may be `sample_a.txt/content.md` or `sample_a.txt`; citation `path`/`label` may be `sample_a.txt/content.md`/`content.md` or `sample_a.txt`. Resolve with normalized/fuzzy matching against citation `path`, `label`, and `url`.

### 4. Tutor streaming and citations

Observed stream event types: `start`, `start-step`, `reasoning-start`, `reasoning-delta`, `reasoning-end`, `tool-input-start`, `tool-input-delta`, `tool-input-available`, `tool-output-available`, `data-citations`, `text-start`, `text-delta`, `text-end`, `finish-step`, `finish`, `data-output`, `data-turn-limit`.

- **English:** 7.254s; answer correctly summarized Maravela and cited `sample_a.txt`; 5 `text-delta` events; `data-citations` event arrived before the text; `turns.get().output_citations` was null; assistant message history parts were `reasoning`, `dynamic-tool`, `data-citations`, `text`.
- **Hindi:** 5.041s; main answer in Hindi (Devanagari ratio 0.682), but it appended an English meta sentence: `The Hindi translation has been delivered above.` The answer included `[cite:47217cd5]`, but **no new `data-citations` event** was emitted on this later turn (the session had already seen that citation in the English turn).
- **Tamil:** 3.112s; main answer in Tamil (Tamil ratio 0.765), but it appended `The Tamil translation was delivered above.` The answer included `[cite:47217cd5]`, again with **no new `data-citations` event**.
- `finish` event shape: `{type: "finish", finishReason: "stop", messageMetadata: {usage: {inputTokens, cachedInputTokens, outputTokens, workingSeconds, webSearchRequests}}}`.
- Tutor text contains `[cite:<id>]` markers; the UI should strip or render them.
- **Decision:** prompt the tutor to respond only in the target language and not add meta commentary. Collect citations across the session (or resolve `cite_id` via the knowledge-base citation endpoints) because later turns may reuse a citation without re-emitting `data-citations`.

### 5. STT and TTS

#### STT (`saaras:v4`)

| Test | Result | Latency |
|---|---|---|
| English WAV (`tts_en.wav`) | Exact transcript; `language_code: en-IN`; `language_probability: 1.0` | 0.43s |
| Hindi WAV (`tts_hi.wav`) | Exact transcript; `language_code: hi-IN`; `language_probability: 1.0` | 0.258s |
| WebM/Opus (`sample.webm`, 31,448 bytes, converted with ffmpeg) | Exact transcript; `language_code: en-IN`; `language_probability: 1.0` | 0.234s |

- Request shape: `client.speech_to_text.transcribe(file=open(path, "rb"), model="saaras:v4", mode="transcribe", language_code="unknown")`.
- Response fields observed: `request_id`, `transcript`, `language_code`, `language_probability`, `segments`, `timestamps`, `words`.
- **Decision:** browser WebM/Opus works directly with `saaras:v4`; no browser-side WAV encoding or `ffmpeg` needed.

#### TTS (`bulbul:v4-flash`)

- Request shape: `client.text_to_speech.convert(text=..., language_code=..., speaker=..., model="bulbul:v4-flash", output_audio_codec="wav", speech_sample_rate=22050)`.
- Response shape: `{request_id, audios: [base64...]}`; decode `audios[0]` before writing. English and Hindi outputs both started with `RIFF` (valid WAV).
- English: 1.129s, speaker `aparna_en_edtech`, 1 audio, base64 length 414,012, decoded 310,508 bytes.
- Hindi: 0.75s, speaker `ishita_hi_edtech`, 1 audio, base64 length 381,084, decoded 285,812 bytes.

#### Default speaker mapping (all 11 tested live)

| Language | Code | Default speaker | Latency |
|---|---|---|---|
| English | `en-IN` | `aparna_en_edtech` | 0.445s |
| Hindi | `hi-IN` | `ishita_hi_edtech` | 0.510s |
| Bengali | `bn-IN` | `roopa_bn_conversational` | 0.543s |
| Kannada | `kn-IN` | `chaitra_kn_narration` | 0.559s |
| Malayalam | `ml-IN` | `sreejith_ml_customer` | 0.553s |
| Tamil | `ta-IN` | `gokul_ta_narration` | 0.469s |
| Marathi | `mr-IN` | `mrunal_mr_narration` | 0.469s |
| Telugu | `te-IN` | `kavitha_te_narration` | 0.550s |
| Punjabi | `pa-IN` | `harpreet_pa_narration` | 0.457s |
| Gujarati | `gu-IN` | `pooja_gu_conversational` | 0.556s |
| Odia | `od-IN` | `ipsita_or_customer` | 0.621s |

All first-choice speakers worked; no fallback speaker was needed. Odia speaker IDs use the `or` tag while `language_code` is `od-IN`.

### 6. Cleanup and limits

- Cleanup deleted all 5 sessions, all 4 agents, and the KB: `all_deleted: true`. No cleanup errors.
- The session created with `end_user_id="anveshan-spike-user"` was also deleted successfully, despite the docs' caveat that end-user sessions cannot be deleted.
- No rate-limit or credit errors were observed.
- Observed latencies: KB create 0.37s; small TXT upload→ready ~2.7s; agent apply ~1.55s; tutor turn 2.8–7.3s; structured initial 11–19s; structured expand 5.9s with fallback (15.7s failed with `sarvam-105b`); web/hybrid initial 8.3–16.4s; TTS 0.45–1.13s; STT 0.23–0.43s.
- `sarvam-105b` expand hit `max_tokens_per_turn` 40,000 while retrying a schema validation error. With `deepseekv4.1-flash-1017`, both initial and expand completed without `output_errors`/`output_skipped`.
- `sarvamai` 0.1.52 accepted the newer speaker IDs at runtime; upgrade to 0.1.53+ when available for type literals.

## Acceptance criteria

| Criterion | Status |
|---|---|
| Critical KB file-add test has a clear result | **PASS** — same session sees new file; no version change; no session reset; doc B ready 2.741s |
| `MapPatch` structured output works with `sarvam-105b`, or fallback documented | **PASS with fallback** — `sarvam-105b` unreliable (string `"null"` / expand failure); `deepseekv4.1-flash-1017` passed initial + expand |
| KB and web citation shapes recorded | **PASS** — shapes and event locations recorded above |
| STT works with at least WAV; WebM behavior documented | **PASS** — WAV and WebM/Opus both work directly |
| TTS works for English and Hindi; 11-language speaker mapping recorded | **PASS** — all 11 first-choice speakers worked |
| `phase-0-findings.md` has enough detail for Phase 1 without guessing | **PASS** |
| `PROGRESS.md` updated | **PASS** |

## Decisions and plan changes

- **Builder model:** changed from `sarvam-105b` to `deepseekv4.1-flash-1017`. Tutor remains `sarvam-105b`.
- **KB file-add:** adding a file to an already-attached KB requires no agent redeploy or session reset; the same session sees it once `ready`.
- **STT input:** browser WebM/Opus is accepted directly by `saaras:v4`; no WAV conversion needed.
- **TTS defaults:** the 11-language speaker mapping above is now the default mapping.
- **Citation handling:** collect citations from `data-citations` events and `data-output.data.citations`; do not rely on `turns.get().output_citations` alone. Strip/render `[cite:<id>]` markers in tutor text. Later tutor turns may reuse a citation without re-emitting `data-citations`.
- **Tutor language:** instruct the tutor to respond only in the target language and avoid English meta commentary.
- **Cleanup:** all resources deleted successfully, including the end-user session.
- Updated `00-overview.md` with the builder model change, speaker mapping, KB file-add behavior, and Sarvam integration notes.

## Handoff notes for Phase 1

- Use `deepseekv4.1-flash-1017` for the builder and `sarvam-105b` for the tutor.
- Use `AgentSpec` + `sarvam.agents.apply(spec, publish_bindings=True)` for provisioning. `tools=[]` turns all built-ins off; `tools=[WebSearchTool()]` turns on only web search. `publish_bindings=True` publishes and attaches the KB.
- `upload_document(kb_id, filename, data, wait=True, client=sarvam)` waits until `ready`; small TXT took ~2.7s. Store `DocumentInfo.id` as `sarvam_file_id`.
- `sessions.create(end_user_id=...)` works; cleanup succeeded for the end-user session in this run.
- For builder turns, read `data-output` / `data-output-error` / `data-turn-limit` from the stream and `turns.get()` for `structured_output`, `output_errors`, `output_skipped`, `output_note`, `usage`. Validate with the Pydantic `MapPatch` model; reject string `"null"` for nullable fields if you ever use `sarvam-105b` again.
- For tutor streaming, consume `session.turns.stream(input=...)`; `text-delta` carries text, `finish` ends the turn. Collect `data-citations` events; `turns.get().output_citations` is null for non-structured turns. Strip `[cite:<id>]` markers from displayed text.
- `data-citations` event shape: `{type: "data-citations", id: "citations-<cite_id>", data: {citations: [...]}}`.
- KB citation shape: `{cite_id, type: "kb", docId, fileId, collectionId, label, anchor, page}`; structured KB citations may be `type: "kb-tree"` with `path` instead of `docId`/`fileId`.
- Web citation shape: `{cite_id, type: "web", url, title, snippet, publishedDate?, image?, favicon?}`.
- STT: `client.speech_to_text.transcribe(file=..., model="saaras:v4", mode="transcribe", language_code="unknown")`; response includes `transcript`, `language_code`, `language_probability`, `segments`, `timestamps`, `words`.
- TTS: `client.text_to_speech.convert(text=..., language_code=..., speaker=..., model="bulbul:v4-flash", output_audio_codec="wav", speech_sample_rate=22050)`; decode `audios[0]` from base64.
- `sarvamai` 0.1.52 runtime accepts the newer speaker IDs; upgrade to 0.1.53+ when available for type literals.
- The spike script's `--cleanup` flag deletes sessions, agents, and the KB recorded in `apps/api/scripts/.spike_state.json`. If cleanup partially fails, the state file is kept so cleanup can be retried.
