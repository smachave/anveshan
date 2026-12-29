# Progress

## Current status

- **Status:** MVP complete (Phases 0–5), plus post-MVP work: viewport-first workspace redesign, node summaries, CI/CD pipeline, uv migration, upload staging, and the data wipe script.
- **Production URL:** https://anveshan-livid.vercel.app
- **Vercel project:** `anveshan` (team `saurabh-20a5`, Hobby plan)
- **Worker daemon:** `worker`, 1 instance in `sin1`, status `ready`
- **Demo workspace:** https://anveshan-livid.vercel.app/workspaces/2a79ef7b-46b8-4679-b791-6bcff2ae4421 (12 nodes, 61 sources; cookie jar in gitignored `apps/api/scripts/.demo_session.json`)
- **Next step:** Apply migrations `c4e8a1f2b7d3` and `5a7c9e1f3b62` (and run the summary backfill) on Neon `main` before the next production deploy; update Vercel `SARVAM_BUILDER_MODEL` to `deepseekv4.1-flash-1214` (or remove the override) and backfill existing builder agents if desired. Follow-up work: UI localization, all 22 languages, quiz/spaced repetition, sharing, real auth.

## Locked decisions

| Decision | Value |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind + `@xyflow/react` |
| Backend | FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2 |
| Database | Neon Postgres, project `anveshan`, region `aws-ap-southeast-1` |
| Local DB | Neon `dev` branch |
| Production DB | Neon `main` branch |
| Production hosting | Vercel Services (beta) + Vercel Daemon (public beta) + Vercel Blob |
| Vercel region | `sin1` |
| Auth | Signed anonymous cookie |
| Languages | 11-language set; English UI |
| STT | `saaras:v4` (accepts browser WebM/Opus directly) |
| TTS | `bulbul:v4-flash` |
| Builder model | `deepseekv4.1-flash-1214` (Phase 0: `sarvam-105b` unreliable for `MapPatch`; 1214 verified live for initial + expand) |
| Tutor model | `sarvam-105b` |
| TTS speakers | 11-language defaults in `docs/architecture.md` |
| DB driver | Sync SQLAlchemy 2.0 + `psycopg` v3 (`postgresql+psycopg://`); API uses pooled URL, Alembic/worker use direct URL |
| Worker | Postgres `jobs` table, `FOR UPDATE SKIP LOCKED`, 1s poll, retry backoff, SIGTERM graceful stop |
| Phase 1 terminal status | `provisioned` (Phase 2 adds `ready` after initial map generation) |
| Phase 2 terminal status | `ready` (map generated); `provisioned` is legacy/retryable |
| Node suggested questions | Persisted in `nodes.suggested_questions` JSONB (migration `1e0e30688b33`) |
| Initial map sources | All verified turn citations attached to root and each branch (MVP) |
| Builder sessions | Fresh session per attempt, deleted best-effort after the turn (not stored in `sarvam_sessions`) |
| Retry | `POST /api/workspaces/{id}/retry` re-enqueues `bootstrap_workspace` for `error`/`provisioned` workspaces |
| Parsed outline shape | `documents.parsed_outline = {text, char_count, truncated}` |
| Test DB | Isolated `anveshan_test` schema on Neon `dev`, created/dropped per pytest session |
| Expand job retries | `max_attempts=2` (retry once); failures are non-fatal and leave the workspace `ready` |
| Expand failure visibility | Snapshot includes `last_job`; failed `expand_node` jobs add a workspace notice and show error/retry in the branch panel |
| Expand source dedupe | Per node by `(kind, url/title, quote)`; per-child `source_refs` matched when reliable, otherwise all turn citations |
| Expand idempotency | Check `job.result` and children with `created_by_job_id == job.id` before inserting |
| Markdown rendering | Lightweight `MarkdownText` component + KaTeX for LaTeX math (inline `$...$`/`\(...\)`, display `$$...$$`/`\[...\]`) |
| Tutor session seeding | `seed_summary` stored on the new session; prepended only on the first turn (no assistant message after `session.created_at`) |
| Tutor citations | Collect `data-citations`; preserve `[cite:<id>]` markers in stored assistant content; return only referenced, resolved citations in first-appearance order (reused IDs resolve from prior assistant messages); remove unknown markers; no fallback to all turn citations |
| Ask chat | Dedicated overlay drawer (desktop) / full-screen sheet (mobile) toggled by the top-bar Ask button; not persisted, stays mounted while closed; branch panel is branch-only; branch composer is “Expand with a question” |
| Inline citations | Sparse superscripts numbered per assistant message and grouped when adjacent; popover (desktop) / bottom sheet (mobile) shows source metadata and verbatim excerpt; legacy messages without markers show a collapsed “Sources (N)” disclosure |
| Branch citations | Builder emits `[cite:<filename/url>]` in expanded summary/explanation/key points; expansion resolves refs to source IDs and drops unknown markers; click opens the shared citation popover/sheet; no bulk branch Sources panel; older explored nodes without markers show no citations |
| Citation excerpts | On-demand `GET /api/workspaces/{id}/messages/{message_id}/citations/{cite_id}`: web citations return stored snippet; document citations try `citations.get` → KB search → `citations.resolve` → matched search hit content; never fabricates a quote |
| Add document existing KB | Upload to the same KB; no agent redeploy or tutor session restart |
| Add document web-only | Create/attach KB, redeploy builder + tutor, mode → `hybrid`, restart tutor session + `session_restarted` notice |
| Add document failure | Non-fatal; workspace stays `ready`, document marked `failed`, notice added |
| Voice limits | STT 10 MB server limit + 60s client auto-stop; TTS 1,500 chars after Markdown strip; optional `workspace_id` for workspace speaker |
| Session reset banner | Client-side dismissal stored in `localStorage` keyed by workspace |
| Tutor stream errors | SSE `error` event; user message kept, no partial assistant message saved |
| Production storage | Vercel Blob private store via `vercel-blob` sync SDK; `BLOB_READ_WRITE_TOKEN` required in production; local filesystem in development |
| Production upload limit | 4 MB document limit in production (Vercel Function 4.5 MB body limit); 20 MB in development; client uploads not implemented |
| Vercel deployment | Project `anveshan` (team `saurabh-20a5`), production URL https://anveshan-livid.vercel.app, API + daemon in `sin1`, Services + Daemons beta worked (no fallback) |
| Mobile layout | Mobile focus stack + bottom branch sheet + full-screen Ask chat sheet below `lg`; outline list fallback for React Flow |
| Fonts | Noto Sans + script-specific Noto fonts via Google Fonts |
| Demo seed | `apps/api/scripts/seed_demo.py`, idempotent via gitignored `.demo_session.json`, `--force` recreates |
| Python tooling | `uv` in `apps/api`: `uv.lock` + `.python-version` (3.12), dev deps in `[dependency-groups] dev`, `uv sync` / `uv run` everywhere |

## Open questions / risks

- Tutor `sarvam-105b` sometimes appends an English meta sentence after Hindi/Tamil answers; prompt it to respond only in the target language.
- Later tutor turns may reuse a `[cite:<id>]` marker without re-emitting a `data-citations` event; Phase 4 resolves these from prior assistant messages in the workspace by `cite_id` (KB citation endpoints not needed).
- `turns.get().output_citations` is not populated for non-structured tutor/web/hybrid turns; collect citations from `data-citations` events and `data-output.data.citations`.
- Vercel Services and Daemons are beta; they worked on the Hobby plan for this deployment (daemon 1 instance in `sin1`). Local `vercel build` on Windows can fail with an EPERM symlink error in the Vercel CLI cache; use remote build (`vercel --prod`) or a non-Windows environment.
- Production document uploads are limited to 4 MB because Vercel Functions cap request bodies at 4.5 MB. Client-side direct-to-Blob uploads were not implemented for the MVP.
- Worker handles `bootstrap_workspace`, `expand_node`, `add_document`, and `delete_document`.
- Workspace page polls while workspace status is `queued`/`provisioning`/`ingesting`/`building_map` or an `active_job` exists; `ready` is the terminal success state.
- Builder tends to add children even for simple follow-up questions; the “0 children when no new sub-topic” instruction is not reliably followed (live follow-up added 4 children). Consider stronger prompt wording or a server-side heuristic in a later phase.
- Existing workspaces keep their already-provisioned builder agent model; only new workspaces (and workspaces whose agents are re-applied when adding a document) pick up `deepseekv4.1-flash-1214`. A backfill script has not been added yet.
- Document citation dedupe by `(kind, url/title, quote)` collapses multiple page citations with no quote into one source per node; revisit if per-page source granularity is needed.
- Sarvam `knowledge_bases.files.markdown` returned `404 CHAT_NOT_FOUND` live for TXT and PDF (with/without `agent_id`); outline fetch logs a warning and continues with the KB alone. Revisit if Sarvam enables/fixes the parsed-markdown endpoint.
- Document-mode structured citations arrive as `kb-tree` with generic label `content.md`; normalization maps them to the uploaded document filename. Watch citation shapes during Phase 3 expansion.
- Voice endpoints are implemented; STT duration is enforced via a 10 MB server size limit and a 60s client auto-stop (the server does not parse audio duration). TTS truncates stripped text to 1,500 characters.
- Add-document retry after a partial failure past document-ready could add a duplicate `source_added` notice; not observed in the live run.
- `sarvamai` 0.1.52 still lacks newer speaker IDs in its type literals; runtime accepts them (upgrade to 0.1.53+ when available).

## Session log

### 2026-12-25 — Planning

- Wrote `docs/plan/00-overview.md` and phases 0–5.
- No application code written yet.
- Next: Phase 0 spike.

### 2026-12-25 — Phase 0 implementation (blocked on key)

- Implemented `apps/api/scripts/spike_sarvam.py` and `docs/plan/phase-0-findings.md`.
- Added `.gitignore` for `.env`, spike state/results, and generated artifacts.
- Offline `--dry-run` passed; no live Sarvam calls were made because `SARVAM_API_KEY` is not set.
- Decisions: no locked decisions changed; candidate TTS speaker mapping and fallback model are documented as pending live verification.
- Known issues: all live acceptance criteria remain pending; end-user sessions cannot be deleted via the API (cleanup caveat documented).
- Next: set `SARVAM_API_KEY`, run the spike script, record live results in `phase-0-findings.md`, then start Phase 1.

### 2026-12-25 — Phase 0 live run

- Live run completed in ~119s; cleanup deleted all 5 sessions, 4 agents, and the KB (`all_deleted: true`).
- Critical KB file-add test **PASS**: same session saw document B after ~2.7s; no agent version change; no session reset; fallback not needed.
- `sarvam-105b` `MapPatch` structured output unreliable (string `"null"` for nullable fields; expand failed with schema validation error/retry loop hitting `max_tokens_per_turn`). `deepseekv4.1-flash-1017` passed initial and expand; builder model changed to `deepseekv4.1-flash-1017`.
- Citations arrive in `data-citations` events (KB `type: "kb"`, web `type: "web"`); `data-output.data.citations` appears for some structured KB turns; `turns.get().output_citations` is null for non-structured tutor/web/hybrid turns. Tutor text includes `[cite:<id>]` markers; later turns may reuse a citation without a new event.
- STT WAV and WebM/Opus both work directly; TTS English/Hindi and all 11 default speakers work.
- Files changed: `docs/plan/phase-0-findings.md`, `docs/plan/00-overview.md`, `docs/plan/PROGRESS.md`, `docs/plan/03-phase-2-ingestion-initial-map.md`, `docs/plan/04-phase-3-expansion-followups.md`, `docs/plan/05-phase-4-tutor-voice.md`.
- Next: start Phase 1.

### 2026-12-25 — Phase 1 implementation

- Implemented the full Phase 1 foundation: backend models/migration/auth/storage/jobs/worker/Sarvam wrapper/provisioning/endpoints, frontend library + new-workspace modal + workspace page, tests, README.
- Neon `dev` branch created; Alembic initial migration applied and verified (10 tables, partial unique indexes present).
- Backend tests: 26 passed. Frontend tests: 9 passed; production build passed.
- Live E2E with real Sarvam passed for document, web-only, and hybrid workspaces; status moved `queued → provisioning → provisioned`; document workspace also created through the browser UI; cleanup via API deleted Sarvam sessions/agents/KB and DB rows.
- Provisioning latency observed: document ~9s (KB create + ~3s upload-to-ready + two agent applies + session), web-only ~4s, hybrid ~8s.
- Connection check: Neon pooled `DATABASE_URL` works for FastAPI; direct `DATABASE_URL_DIRECT` works for Alembic and the worker.
- Sarvam SDK method names used in `app/services/sarvam.py`:
  - KB: `client.knowledge_bases.create(name=..., description=...)`, `client.knowledge_bases.delete(kb_id)`, `upload_document(kb_id, filename, data, mime_type=..., wait=True, timeout=300.0, poll_seconds=1.0, client=client)`.
  - Agents: `client.agents.apply(spec, publish_bindings=...)`, `client.agents.delete(agent_id)`, `client.agents.get(agent_id)`.
  - Sessions/turns: `client.agents.sessions.create(agent_id=..., title=..., end_user_id=..., metadata=..., idempotency_key=...)`, `client.agents.sessions.delete(session_id)`, `client.agents.sessions.get(session_id)`, `session.turns.stream(input=...)`, `session.turns.create(input=..., wait=...)`, `session.turns.get(response_id)`.
  - Voice: `SarvamAI(api_subscription_key=..., timeout=120)`, `client.speech_to_text.transcribe(file=(filename, bytes, content_type), model="saaras:v4", mode="transcribe", language_code=...)`, `client.text_to_speech.convert(text=..., language_code=..., speaker=..., model="bulbul:v4-flash", output_audio_codec="wav", speech_sample_rate=22050)` (decode `audios[0]` base64).
- Decisions: sync SQLAlchemy + psycopg v3; normalize `postgresql://` to `postgresql+psycopg://`; tests use isolated `anveshan_test` schema; delete workspace also removes local stored files; worker suppresses httpx INFO logs to avoid presigned URL leakage; workspace page treats `provisioned` as terminal for Phase 1.
- Known issues: Phase 1 worker only handles `bootstrap_workspace`; voice endpoints not exposed yet; `sarvamai` 0.1.52 type literals lag newer speaker IDs.
- Files changed: `README.md`, `.gitignore`, `apps/api/**`, `apps/web/**`, `docs/plan/PROGRESS.md`.
- Next: Phase 2 — ingestion and initial map generation + React Flow.

### 2026-12-25 — Phase 2 implementation

- Implemented initial map generation end-to-end: `MapPatch` schema/validator, document outline fetch + builder, structured turn citation collection, atomic persistence (root, children, sources, map event, guide message, `graph_version=1`, `ready`), retry handling, and no partial nodes on failure.
- Added `nodes.suggested_questions` JSONB column via Alembic migration `1e0e30688b33` (applied to Neon `dev`).
- API: snapshot includes `sources` and `node_count`; workspace list includes `node_count`; added `POST /api/workspaces/{id}/retry`.
- Frontend: React Flow canvas (`@xyflow/react` + `dagre`), custom `MindMapNode`, `WorkspaceHeader`, `GuidePanel`, workspace loading/error/retry/empty states, library node counts and updated dates.
- Tests: 48 backend passed; 12 frontend passed; `npm run build` passed.
- Live E2E: document/web/hybrid all reached `ready` (builder latency 8.28s / 11.99s / 20.68s; total 30.15s / 22.07s / 38.01s); 5 / 7 / 6 nodes, max depth 1, sources 25 / 112 / 102; reload restored same map; cleanup 204.
- Known issue: `knowledge_bases.files.markdown` returned `404 CHAT_NOT_FOUND` live for TXT/PDF, so `parsed_outline` stayed null and the builder used the KB alone. Document `kb-tree` citations use label `content.md`; normalization now uses the matched uploaded filename.
- Files changed: `apps/api/app/models/node.py`, `apps/api/app/schemas/map.py`, `apps/api/app/schemas/workspace.py`, `apps/api/app/services/citations.py` (new), `apps/api/app/services/map_builder.py` (new), `apps/api/app/services/sarvam.py`, `apps/api/app/services/provisioning.py`, `apps/api/app/routers/workspaces.py`, `apps/api/alembic/versions/1e0e30688b33_add_suggested_questions_to_nodes.py` (new), `apps/api/tests/fakes.py`, `apps/api/tests/test_provisioning.py`, `apps/api/tests/test_sarvam_wrapper.py`, `apps/api/tests/test_map_builder.py` (new), `apps/web/package.json`, `apps/web/package-lock.json`, `apps/web/src/types/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/components/MindMapNode.tsx` (new), `apps/web/src/components/MindMapCanvas.tsx` (new), `apps/web/src/components/WorkspaceHeader.tsx` (new), `apps/web/src/components/GuidePanel.tsx` (new), `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/LibraryPage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `apps/web/src/pages/LibraryPage.test.tsx`, `apps/web/src/test/setup.ts`, `README.md`, `docs/plan/PROGRESS.md`.
- Next: Phase 3 — branch expansion and follow-ups.

### 2026-12-25 — Phase 3 implementation

- Implemented branch expansion end-to-end: `POST /api/workspaces/{id}/expand`, `expand_node` job handler, expand prompt, validation/dedupe/depth/budget enforcement, per-child source matching and source dedupe, atomic persistence, idempotent retries, non-fatal failure handling, and `last_job` in snapshots.
- Frontend: full guide panel with Markdown explanation, key points, sources, clickable suggested questions, follow-up input, progress/error/retry states, depth-5 notice; node Explore button/spinner/new-node highlight; fit-to-target-and-children; polling while an expansion job is active.
- Tests: 66 backend passed (18 new expansion tests); 19 frontend passed (7 new); `npm run build` passed.
- Live E2E: explore branch 14.13s total (builder 11.02s, 4 children, 7 citations, input 43,997 / cached 41,216 / output 1,579); follow-up on leaf 13.43s total (builder 10.96s, 4 children, input 28,602 / cached 26,496 / output 1,138); 409 conflict verified; all Sarvam/DB resources cleaned up.
- Known issues: builder added children on a simple follow-up instead of returning 0; document source dedupe collapses page citations without quotes; `knowledge_bases.files.markdown` still 404 `CHAT_NOT_FOUND`.
- Files changed: `apps/api/app/schemas/workspace.py`, `apps/api/app/services/citations.py`, `apps/api/app/services/sarvam.py`, `apps/api/app/services/expansion.py` (new), `apps/api/app/services/jobs.py`, `apps/api/app/worker.py`, `apps/api/app/routers/workspaces.py`, `apps/api/tests/test_expansion.py` (new), `apps/api/tests/test_workspace_creation.py`, `apps/api/tests/test_auth_scoping.py`, `apps/web/src/types/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/components/MarkdownText.tsx` (new), `apps/web/src/components/MindMapNode.tsx`, `apps/web/src/components/MindMapCanvas.tsx`, `apps/web/src/components/GuidePanel.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `apps/web/src/index.css`, `README.md`, `docs/plan/PROGRESS.md`.
- Next: Phase 4 — tutor chat, add-document/session reset, voice.

### 2026-12-26 — Phase 4 implementation

- Implemented tutor session lifecycle, seed context, streaming `/ask` SSE with citation resolution and marker stripping, add-document flow (existing KB no restart; web-only → hybrid restart), STT/TTS endpoints, and chat/voice/add-source UI.
- Tests: 88 backend passed (22 new); 28 frontend passed (9 new); `npm run build` passed.
- Live E2E: document bootstrap 20.74s; general tutor chat 13.29s; node-context chat 6.86s; add second document to existing KB 7.55s (no restart) + follow-up 5.3s; web-only → hybrid 10.79s (session restarted, seed 1,354 chars) + post-restart question 5.64s; TTS English 3.45s / 162,332 bytes WAV, Hindi 2.2s / 197,612 bytes WAV; STT English 1.73s exact transcript; cleanup 204 for both workspaces.
- Known issues: `knowledge_bases.files.markdown` still 404 `CHAT_NOT_FOUND`; STT duration enforced by 10 MB size + 60s client auto-stop; TTS truncates to 1,500 chars.
- Files changed: `apps/api/app/main.py`, `apps/api/app/routers/workspaces.py`, `apps/api/app/routers/voice.py` (new), `apps/api/app/schemas/workspace.py`, `apps/api/app/schemas/voice.py` (new), `apps/api/app/services/tutor.py` (new), `apps/api/app/services/documents.py` (new), `apps/api/app/services/voice.py` (new), `apps/api/app/services/provisioning.py`, `apps/api/app/services/jobs.py`, `apps/api/app/worker.py`, `apps/api/tests/fakes.py`, `apps/api/tests/test_tutor.py` (new), `apps/api/tests/test_add_document.py` (new), `apps/api/tests/test_voice.py` (new), `apps/api/tests/test_workspace_creation.py`, `apps/web/src/types/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/components/ChatPanel.tsx` (new), `apps/web/src/components/SpeakerButton.tsx` (new), `apps/web/src/components/useVoiceRecorder.ts` (new), `apps/web/src/components/AddSourceModal.tsx` (new), `apps/web/src/components/GuidePanel.tsx`, `apps/web/src/components/WorkspaceHeader.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `apps/web/src/test/setup.ts`, `apps/web/vite.config.ts`, `README.md`, `docs/plan/PROGRESS.md`.
- Next: Phase 5 — recap, polish, Vercel deployment, demo seed.

### 2026-12-26 — Phase 5 implementation

- Implemented recap end-to-end (endpoint, non-fatal worker job, fresh tutor session, `messages.kind="recap"` migration `9b2f4c7a1d10`, snapshot `recap`, guide-panel card with speaker + collapsible recall questions, header button/progress/error/retry).
- Implemented polish: mobile Map/Guide/Chat tabs + outline fallback, Noto fonts for the 11 languages, focus/accessibility improvements, reduced motion, `onlyRenderVisibleElements`, connection-error retry banner, client-side file validation.
- Added Vercel Blob storage (`VercelBlobStorage` + `make_storage`), production 4 MB upload limit, `vercel.json` with Services + Daemon, `.vercelignore`, worker container config fix (`REPO_ROOT`), and `httpx2` log suppression.
- Provisioned Vercel project `anveshan`, private Blob store `anveshan-uploads` (`sin1`), production env vars, Neon `main` migrations, and deployed to https://anveshan-livid.vercel.app. API function and worker daemon run in `sin1`; daemon `ready` (1/1). No Vercel fallback needed.
- Production smoke test passed (document PDF bootstrap, expand, follow-up, tutor SSE, recap, TTS/STT, add document, reload persistence, Neon row checks, no runtime errors).
- Seeded demo workspace `2a79ef7b-46b8-4679-b791-6bcff2ae4421` (12 nodes, 61 sources) via `apps/api/scripts/seed_demo.py`.
- Tests: 100 backend passed; 33 frontend passed; `npm run build` passed.
- Known issues: production upload limit 4 MB; `knowledge_bases.files.markdown` still 404 `CHAT_NOT_FOUND`; builder adds children on simple follow-ups; `sarvamai` 0.1.52 speaker type literals lag newer IDs.
- Files changed: `vercel.json`, `.vercelignore`, `.gitignore`, `README.md`, `apps/api/pyproject.toml`, `apps/api/.env.example`, `apps/api/Dockerfile` (existing, used by daemon), `apps/api/app/config.py`, `apps/api/app/main.py`, `apps/api/app/deps.py`, `apps/api/app/worker.py`, `apps/api/app/models/message.py`, `apps/api/app/schemas/workspace.py`, `apps/api/app/routers/workspaces.py`, `apps/api/app/services/documents.py`, `apps/api/app/services/jobs.py`, `apps/api/app/services/storage.py`, `apps/api/app/services/recap.py` (new), `apps/api/alembic/versions/9b2f4c7a1d10_add_message_kind.py` (new), `apps/api/scripts/seed_demo.py` (new), `apps/api/tests/test_recap.py` (new), `apps/api/tests/test_storage.py`, `apps/web/index.html`, `apps/web/src/index.css`, `apps/web/src/types/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/hooks/useMediaQuery.ts` (new), `apps/web/src/components/OutlineList.tsx` (new), `apps/web/src/components/WorkspaceHeader.tsx`, `apps/web/src/components/GuidePanel.tsx`, `apps/web/src/components/MindMapCanvas.tsx`, `apps/web/src/components/MindMapNode.tsx`, `apps/web/src/components/NewWorkspaceModal.tsx`, `apps/web/src/components/AddSourceModal.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/plan/PROGRESS.md`.
- Next: MVP complete. Follow-up work: UI localization, all 22 languages, quiz/spaced repetition, sharing, real auth.

### 2026-12-26 — Migrate Python tooling to uv

- Migrated `apps/api` to `uv`: moved `pytest`/`httpx` to `[dependency-groups] dev`, pinned Python 3.12 via `.python-version`, generated `uv.lock`, recreated `.venv` with `uv sync`.
- Updated `apps/api/Dockerfile` to install uv (`ghcr.io/astral-sh/uv:0.12.13`), sync with `uv sync --frozen --no-dev` (deps layer then project), and put `/app/.venv/bin` on `PATH` so the existing `uvicorn` CMD and `vercel.json` daemon command (`python -m app.worker`) are unchanged.
- Updated `README.md` setup/run/test/migrate/seed commands to `uv sync` and `uv run ...`.
- Decisions: uv is the only Python toolchain for `apps/api`; `uv.lock` and `.python-version` are committed; dev deps live in the `dev` dependency group.
- Tests: 100 backend tests pass under `uv run pytest` (verified in an isolated copy with a separate schema because another session was running pytest concurrently against the shared `anveshan_test` schema). Docker image build not run locally (Docker unavailable).
- Known issues: none from the migration.
- Files changed: `apps/api/pyproject.toml`, `apps/api/uv.lock` (new), `apps/api/.python-version` (new), `apps/api/Dockerfile`, `README.md`, `docs/plan/PROGRESS.md`.
- Next: commit the uv migration.

### 2026-12-26 — Temporary upload staging and full-data wipe script

- Changed upload storage to temporary staging: after a document is uploaded to Sarvam and marked `ready`, `discard_staged_file` deletes the staged Blob/local file (best-effort; failures are logged). Already-ready documents also discard stale staged files on retry. Failed uploads keep the staged file for retry; workspace deletion still cleans up any leftovers.
- Added `apps/api/scripts/wipe_data.py`: Anveshan-scoped Sarvam cleanup by default (`anveshan-*` names + DB-referenced IDs; sessions by agent/metadata/DB), `--all-sarvam` opt-in, Vercel Blob (`workspaces/` prefix) or local `UPLOAD_DIR` cleanup, Postgres `TRUNCATE ... RESTART IDENTITY CASCADE` excluding `alembic_version`, local state file cleanup, `--dry-run`, `DELETE` confirmation, `--yes`, and `--skip-*` flags. Sarvam/storage failures skip Postgres truncation so DB references remain for retry.
- Added `apps/api/tests/test_wipe_data.py` (selection scope, delete order, credential-free DB label, URL normalization, local storage cleanup) and updated provisioning/add-document tests for staged-file deletion.
- Updated `README.md` storage notes and added a wipe-data section.
- Decisions: keep Blob/local storage only as temporary staging; original files are not retained after Sarvam accepts them. No download endpoint exists today; future downloads can use Sarvam `knowledge_bases.files.download_url`.
- Tests: 106 backend tests pass under `uv run pytest` (including new wipe-script tests and staged-file deletion assertions); `wipe_data.py --dry-run` verified against the dev environment.
- Files changed: `apps/api/app/services/documents.py`, `apps/api/app/services/provisioning.py`, `apps/api/scripts/wipe_data.py` (new), `apps/api/tests/test_add_document.py`, `apps/api/tests/test_provisioning.py`, `apps/api/tests/test_wipe_data.py` (new), `README.md`, `docs/plan/PROGRESS.md`.
- Next: run the wipe script with `--dry-run` against the target environment, then `--yes` when ready.

### 2026-12-27 — GitHub Actions CI/CD pipeline

- Added `.github/workflows/ci-cd.yml`: runs on pull requests and pushes to `master`; `test-api` (pytest against a `postgres:17` service container), `test-web` (`npm test` + `npm run build`), and a `deploy` job gated on both tests for pushes to `master` only.
- Deploy job links the Vercel project, runs `alembic upgrade head` against Neon `main` using `DATABASE_URL_DIRECT`, deploys with `vercel deploy --prod --yes` (remote build), and smoke-checks `/api/health`.
- Required GitHub repository secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `DATABASE_URL_DIRECT`. Application secrets remain in Vercel.
- Updated `README.md` with the automated pipeline, required secrets, and manual deployment fallback.
- Decisions: production deploys only from `master`; tests gate deployment; migrations run before deploy (keep migrations additive/backward-compatible); API tests use a throwaway Postgres service instead of Neon.
- Known issues: workflow has not run yet — secrets must be added in GitHub; if Vercel Git integration is connected, disable it to avoid racing with Actions.
- Files changed: `.github/workflows/ci-cd.yml` (new), `README.md`, `docs/plan/PROGRESS.md`.
- Next: add the four GitHub secrets, push to `master`, and verify the first workflow run.

### 2026-12-27 — Delete workspace from the UI

- Added `DeleteWorkspaceDialog` with confirmation, pending state, and API error display; wired it into the library cards and the workspace header.
- Library cards now expose a sibling Delete action (not nested inside the card link) and remove the card locally after a successful delete; deleting the last workspace shows the empty state.
- Workspace page Delete navigates back to the library with `replace: true`; the button is disabled while an active job exists.
- Backend `DELETE /api/workspaces/{id}` now returns `409` when a queued/running job exists, preventing deletion from racing the worker.
- Tests: frontend 40 tests pass (`npm test`) and `npm run build` passes; full backend suite passes under `uv run pytest` (including the new active-job `409` test).
- Files changed: `apps/api/app/routers/workspaces.py`, `apps/api/tests/test_workspace_creation.py`, `apps/api/tests/test_recap.py`, `apps/web/src/components/DeleteWorkspaceDialog.tsx` (new), `apps/web/src/components/DeleteWorkspaceDialog.test.tsx` (new), `apps/web/src/components/WorkspaceHeader.tsx`, `apps/web/src/pages/LibraryPage.tsx`, `apps/web/src/pages/LibraryPage.test.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/plan/PROGRESS.md`.
- Next: commit.

### 2026-12-27 — Fix deploy migration import-time engine crash

- Root cause: the deploy workflow's migration step only sets `DATABASE_URL_DIRECT`, but `alembic/env.py` imported `normalize_database_url` from `app.db`, whose module-level `engine = make_engine(_settings.database_url)` ran at import time with an empty `DATABASE_URL` and raised `sqlalchemy.exc.ArgumentError: Could not parse SQLAlchemy URL from given URL string`.
- Moved `normalize_database_url`, `make_engine`, and `make_session_factory` into a new side-effect-free `app/database.py`; `app/db.py` now only owns the app-wide engine/session factory and `get_db`. Updated `alembic/env.py`, `app/worker.py`, and `tests/conftest.py` to import the helpers from `app.database` (also removes the same import-time hazard from the worker).
- Verified `alembic upgrade head --sql` succeeds with `DATABASE_URL` empty and only `DATABASE_URL_DIRECT` set; backend tests pass.
- Decisions: keep `app/db.py` as the single place that creates the module-level engine; pure DB helpers live in `app/database.py`.
- Known issues: none from this fix.
- Files changed: `apps/api/app/database.py` (new), `apps/api/app/db.py`, `apps/api/alembic/env.py`, `apps/api/app/worker.py`, `apps/api/tests/conftest.py`, `docs/plan/PROGRESS.md`.
- Next: push to `master` and verify the deploy workflow migrates and deploys.

### 2026-12-27 — Focused radial map navigation and whole-map toggle

- Replaced the global dagre canvas with a focused branch view: the selected node sits in the center, its direct children are arranged radially around it, and only that neighborhood is rendered. Parent navigation is available through a toolbar button and breadcrumb.
- Added a `Focus | Whole map` toggle. Whole map uses dagre left-to-right with compact overview cards, a MiniMap, and a highlighted root-to-focused path; clicking any overview node switches to focus mode on that node.
- Added a stacked focus view for phones (<640px) that reuses the same focus state and cards; the whole-map toggle is hidden there and the existing outline remains the full-map navigation.
- Expansion now focuses the target node when research starts, so new children fan out around it when the job completes. Completion no longer steals focus if the user navigated away.
- Extracted shared `NodeCard`, added pure focus/radial and whole-map layout modules, and added `FitViewOnChange` so viewport fitting waits for React Flow node measurement and does not re-fit on polling updates.
- Decisions: keep `@xyflow/react`; keep `dagre` for the whole-map overview only; radial layout is reserved for the max-7-node focus view; pane click / “Back to overview” returns to root overview; clearing chat node context does not move the camera.
- Tests: frontend 50 tests pass (`npm test`), including new layout unit tests and page tests for focus, parent navigation, whole-map toggle, leaf state, and mobile stack; `npm run build` passes. Verified focus, whole-map, and mobile views in a browser against a mock API.
- Known issues: none from this change. The focus view fits six children at roughly 0.74 zoom on the desktop canvas; titles/hooks are line-clamped and full text remains in the guide panel.
- Files changed: `apps/web/src/components/NodeCard.tsx` (new), `apps/web/src/components/MindMapNode.tsx`, `apps/web/src/components/MindMapCanvas.tsx`, `apps/web/src/components/FocusMapView.tsx` (new), `apps/web/src/components/WholeMapView.tsx` (new), `apps/web/src/components/MobileFocusStack.tsx` (new), `apps/web/src/components/MapToolbar.tsx` (new), `apps/web/src/components/FitViewOnChange.tsx` (new), `apps/web/src/components/mindMapLayout.ts` (new), `apps/web/src/components/mindMapLayout.test.ts` (new), `apps/web/src/components/wholeMapLayout.ts` (new), `apps/web/src/components/wholeMapLayout.test.ts` (new), `apps/web/src/components/GuidePanel.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/plan/PROGRESS.md`.
- Next: commit the map navigation change.

### 2026-12-27 — Render focus-view cards at full height

- Focus-view cards (`center`/`child`) now use `min-h-*` instead of fixed heights and clamp titles/hooks at 4 lines instead of 2/1, so long titles and hooks are no longer clipped on desktop or in the mobile stack. Overview cards stay fixed at 184×72 with 2-line clamps.
- `getRadialPositions` now returns card center points and `FocusMapView` sets React Flow `nodeOrigin={[0.5, 0.5]}` with width-only node styles, so cards of any measured height stay centered on the ring; `FOCUS_RADIUS` raised 268 → 290 and the desktop canvas `sm:h-[560px]` → `sm:h-[620px]` to keep six tall children from overlapping and reduce fit zoom-out.
- Card sizes moved to `NODE_CARD_SIZES` in `NodeCard.tsx` (widths/min-heights) and the unused `FOCUS_*_WIDTH/HEIGHT` layout constants were removed; Tailwind classes remain literal strings.
- Decisions: keep a 4-line cap on focus titles/hooks because the root `hook` is seeded from the up-to-4,000-char root overview; hooks also get a `title` tooltip for the full text.
- Tests: frontend 59 tests pass (`npm test`), including updated radial geometry tests (worst-case 220/210 px card heights) and new `NodeCard.test.tsx`; `npm run build` passes.
- Known issues: none from this change. With six tall children the focus view fits at roughly 0.8 zoom.
- Files changed: `apps/web/src/components/NodeCard.tsx`, `apps/web/src/components/NodeCard.test.tsx` (new), `apps/web/src/components/FocusMapView.tsx`, `apps/web/src/components/mindMapLayout.ts`, `apps/web/src/components/mindMapLayout.test.ts`, `docs/plan/PROGRESS.md`.
- Next: commit the focus-view card fix.

### 2026-12-27 — Viewport-first workspace redesign

- Backend: added nullable `nodes.summary` (Alembic `c4e8a1f2b7d3`, applied to Neon `dev`), optional `MapPatch.target_summary` (max 1200), and `NodeRead.summary`. Expansion normalizes/derives a ≤400-char plain-text TL;DR (`_strip_inline_markdown`, `_normalize_summary`, `_derive_summary`), prompts the builder for it, persists it on the target, and leaves new children `summary=None`; initial maps reject non-empty `target_summary`. Added `app/scripts/backfill_summaries.py` (batched, idempotent, no model calls) and ran it on Neon `dev` (0 rows needed backfill).
- Frontend: replaced the document-style workspace with a full-viewport shell (`h-[100dvh]`, no page scroll): `WorkspaceTopBar`, full-bleed `MindMapCanvas`, overlay `BranchPanel` (desktop ≥1024px) / `BranchSheet` (mobile bottom sheet), `StatusOverlay`, and searchable `WorkspacesSidebar` (overlay from any workspace, page mode on `/`). Removed `GuidePanel`, `WorkspaceHeader`, `OutlineList`, and the library card grid.
- Selection vs focus: clicking a node only selects it; the panel Focus button, toolbar parent chip, and expanding a branch move the camera. Workspaces open on the whole map; fit padding accounts for the open panel (`panelInset`), and panel open state persists in `localStorage`.
- Branch panel: digest-first (`IN SHORT` summary, key points above prose, collapsed `Read full explanation` and `Sources · N` disclosures), suggested questions + “Ask about this branch” composer, Guide tab with embedded full-height `ChatPanel` (“Ask the guide”), and a collapsed recap disclosure. Listen reads the digest only; removed the truncated full-explanation speaker.
- Decisions: kept `getFocusView`’s `selectedId` contract; `FitViewOnChange` accepts per-side padding objects (verified `@xyflow/react@13.1` supports `Padding` objects); renamed the digest helper to `branchDigestHelpers.ts` because Windows/TS cannot include `BranchDigest.tsx` and `branchDigest.ts` differing only in case; extracted shared `BranchContent.tsx` for desktop/mobile panels.
- Tests: backend 111 of 112 tests pass (`uv run pytest`); the only failure is pre-existing `test_jobs.py::test_claim_skips_future_jobs_and_claims_distinct_jobs`, caused by the local clock being ~1.5h behind Neon DB `now()` (unrelated to this change; targeted expansion/map_builder/backfill tests pass). Frontend 66 tests pass (`npm test`); `npm run build` passes. Verified the viewport sweep in a browser against a mock API: `document.body.scrollHeight === document.body.clientHeight` at 1440×900, 1280×800, 1024×768, and 390×844; selection-only click, Focus drill, collapsed sources, and sidebar toggle verified.
- Known issues: `WorkspacePage.tsx` is 678 lines (down from 918; layout moved to components, remaining polling/job/action state). Migration/backfill still need to be applied to Neon `main` before a production deploy. Local-vs-Neon clock skew makes `test_jobs.py::test_claim_skips_future_jobs_and_claims_distinct_jobs` fail locally.
- Files changed: `apps/api/app/models/node.py`, `apps/api/app/schemas/map.py`, `apps/api/app/schemas/workspace.py`, `apps/api/app/services/expansion.py`, `apps/api/app/services/map_builder.py`, `apps/api/app/scripts/__init__.py` (new), `apps/api/app/scripts/backfill_summaries.py` (new), `apps/api/alembic/versions/c4e8a1f2b7d3_add_summary_to_nodes.py` (new), `apps/api/tests/fakes.py`, `apps/api/tests/test_expansion.py`, `apps/api/tests/test_map_builder.py`, `apps/api/tests/test_backfill_summaries.py` (new), `apps/web/src/App.tsx`, `apps/web/src/index.css`, `apps/web/src/types/index.ts`, `apps/web/src/hooks/useStoredFlag.ts` (new), `apps/web/src/components/WorkspaceTopBar.tsx` (new), `apps/web/src/components/WorkspacesSidebar.tsx` (new), `apps/web/src/components/BranchPanel.tsx` (new), `apps/web/src/components/BranchContent.tsx` (new), `apps/web/src/components/BranchDigest.tsx` (new), `apps/web/src/components/BranchSources.tsx` (new), `apps/web/src/components/branchDigestHelpers.ts` (new), `apps/web/src/components/branchDigestHelpers.test.ts` (new), `apps/web/src/components/BranchSheet.tsx` (new), `apps/web/src/components/StatusOverlay.tsx` (new), `apps/web/src/components/ChatPanel.tsx`, `apps/web/src/components/MindMapCanvas.tsx`, `apps/web/src/components/FocusMapView.tsx`, `apps/web/src/components/WholeMapView.tsx`, `apps/web/src/components/MobileFocusStack.tsx`, `apps/web/src/components/FitViewOnChange.tsx`, `apps/web/src/components/MapToolbar.tsx`, `apps/web/src/components/GuidePanel.tsx` (deleted), `apps/web/src/components/WorkspaceHeader.tsx` (deleted), `apps/web/src/components/OutlineList.tsx` (deleted), `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `apps/web/src/pages/LibraryPage.tsx`, `apps/web/src/pages/LibraryPage.test.tsx`, `apps/web/src/components/NodeCard.test.tsx`, `apps/web/src/components/mindMapLayout.test.ts`, `apps/web/src/components/wholeMapLayout.test.ts`, `AGENTS.md`, `docs/plan/PROGRESS.md`.
- Next: apply migration `c4e8a1f2b7d3` to Neon `main` and run `uv run python -m app.scripts.backfill_summaries` before `vercel --prod --yes`; commit the redesign.

### 2026-12-28 — Docs cleanup

- Rewrote `README.md` to remove stale UI/status content, condense known limitations, and link to `docs/` for details.
- Moved deployment details to `docs/deploy.md` and demo seed / data wipe instructions to `docs/operations.md`.
- Folded the still-useful reference from `docs/plan/00-overview.md` and `docs/plan/phase-0-findings.md` into `docs/architecture.md` (updated data model, MapPatch contract, Sarvam notes, env vars).
- Moved `docs/plan/PROGRESS.md` to `docs/PROGRESS.md`; removed the duplicated "Completed" phase narrative and phase tracker; kept current status, locked decisions, open questions/risks, and session log.
- Deleted `docs/plan/` (phase files `01`–`06`, `00-overview.md`, `phase-0-findings.md`); git history preserves them.
- Updated `AGENTS.md` pointers to `docs/architecture.md` and `docs/PROGRESS.md`.
- Decisions: `docs/` holds architecture, deployment, operations, and progress docs; no phase plan files remain in the repo.
- Known issues: none from this change.
- Files changed: `README.md`, `AGENTS.md`, `docs/architecture.md` (new), `docs/deploy.md` (new), `docs/operations.md` (new), `docs/PROGRESS.md` (moved from `docs/plan/PROGRESS.md`), `docs/plan/**` (deleted).
- Next: commit the docs cleanup.

### 2026-12-29 — LaTeX rendering and branch-pane scroll reset

- Added KaTeX rendering (`katex` dependency + `katex/dist/katex.min.css` in `main.tsx`) for all model-generated text. New `components/latex.ts` tokenizes inline code/math and renders LaTeX with `throwOnError: false`; `MarkdownText` now handles display-math blocks (`$$...$$`, `\[...\]`) and inline math (`$...$`, `\(...\)`) while protecting code spans, escaped dollars, and currency amounts. Exported `InlineText` and applied it to node titles/hooks, branch summary/key points, suggested questions, recap recall questions, panel/sheet headers, chat context chip, and map parent chip.
- Kept the Guide tab (Branch/Guide tabs unchanged) after clarifying that “Ask about this branch” expands the map via the builder job while “Ask the guide” is the streaming tutor chat.
- Branch pane scroll reset: `BranchContent` resets its scroll container to the top on selected-node or workspace change; `MobileFocusStack` resets on focus change.
- Decisions: keep the lightweight custom Markdown renderer and add KaTeX directly rather than replacing it with `react-markdown`; support `$...$`, `\(...\)`, `$$...$$`, and `\[...\]`; malformed/unclosed math falls back safely (KaTeX error or plain text).
- Tests: frontend 81 tests pass (`npm test`), including new `MarkdownText.test.tsx` LaTeX cases, NodeCard math rendering, branch-pane scroll reset, and mobile-stack scroll reset; `npm run build` passes.
- Known issues: input placeholders and raw `title`/`aria-label` attributes still show raw LaTeX; TTS (`buildDigestSpeech` / backend `strip_markdown`) does not strip LaTeX. KaTeX fonts add to the web bundle.
- Files changed: `apps/web/package.json`, `apps/web/package-lock.json`, `apps/web/src/main.tsx`, `apps/web/src/components/latex.ts` (new), `apps/web/src/components/MarkdownText.tsx`, `apps/web/src/components/MarkdownText.test.tsx` (new), `apps/web/src/components/BranchDigest.tsx`, `apps/web/src/components/BranchContent.tsx`, `apps/web/src/components/BranchPanel.tsx`, `apps/web/src/components/BranchSheet.tsx`, `apps/web/src/components/ChatPanel.tsx`, `apps/web/src/components/NodeCard.tsx`, `apps/web/src/components/NodeCard.test.tsx`, `apps/web/src/components/MobileFocusStack.tsx`, `apps/web/src/components/MapToolbar.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Pointer-anchored wheel zoom on the mind map

- Switched both desktop map views from scroll-to-pan to pointer-anchored wheel zoom: removed `panOnScroll` and explicitly enabled `zoomOnScroll` and `panOnDrag` with `panOnScroll={false}`. Click-drag pans; wheel/trackpad scroll zooms around the pointer.
- Kept existing min/max zoom, fit-on-change, controls, minimap, and node click behavior; mobile `MobileFocusStack` is unchanged.
- Decisions: use React Flow's built-in pointer-anchored zoom rather than custom viewport math; no recentering toward the screen center.
- Tests: frontend 81 tests pass (`npm test`); `npm run build` passes.
- Known issues: none from this change.
- Files changed: `apps/web/src/components/FocusMapView.tsx`, `apps/web/src/components/WholeMapView.tsx`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Move Explore action into the branch panel header

- Moved the `Explore this branch` action out of the scrollable `BranchDigest` into the fixed header action row of `BranchPanel` (desktop) and `BranchSheet` (mobile), beside `Listen` and `Focus`, so it is visible without scrolling. It keeps the primary solid-moss pill styling, shows `Researching…` while that node expands, and stays hidden for explored nodes and the overview.
- `BranchSheet` now keeps tabs + close on the top row and puts `Listen`, `Focus`, and `Explore this branch` in a dedicated action row below the title so all three fit on narrow screens.
- Removed the button and its now-unused `expanding`/`controlsDisabled`/`onExplore` props from `BranchDigest`; kept the empty-state placeholder and the in-pane `Researching this branch…` banner.
- Tests: frontend 83 tests pass (`npm test`), including header placement (not inside `branch-content-scroll`), hidden for explored nodes, `Researching…` disabled state, and mobile sheet placement; `npm run build` passes.
- Known issues: none from this change.
- Files changed: `apps/web/src/components/BranchPanel.tsx`, `apps/web/src/components/BranchSheet.tsx`, `apps/web/src/components/BranchDigest.tsx`, `apps/web/src/components/BranchContent.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Ask chat and inline citations

- Backend: replaced `CiteMarkerStripper` with streaming-safe `CiteMarkerPassThrough` (holds partial `[cite:` prefixes, drops incomplete markers at flush); assistant content now stores `[cite:<id>]` markers; citation selection returns only referenced, resolved citations in first-appearance order (reused IDs resolve from prior assistant messages) with no fallback to all turn citations; unknown markers are removed from stored content. `build_tutor_prompt` now includes the current map outline (titles, hierarchy, hooks/summaries, explored markers), ready document filenames, and tighter citation instructions (cite only source-dependent claims, 1–3 per answer, no Sources list). Renamed `SESSION_RESTARTED_MESSAGE` and depth-limit copy away from “guide”.
- Frontend: removed Branch/Guide tabs; branch panel/sheet are branch-only with `branch-panel` test ID; added top-bar Ask button and overlay chat drawer (400px desktop) / full-screen mobile sheet that stays mounted while closed; chat header (“Ask about this map”, “Answers from your sources”, Documents/Web/Documents + Web scope), starter prompts, pinned composer, auto-scroll, and selected-node context chip that survives node selection. Branch composer renamed to “Expand with a question” / “Expand”. Added inline superscript citations (numbered per message, adjacent markers grouped, markers ignored inside code/math, unknown markers dropped, streaming markers render non-clickable until resolved), citation popover/sheet with Escape/click-outside/focus return, legacy collapsed “Sources (N)” disclosure, and marker-stripped speaker text.
- Slice 2: extended normalized citations with `file_id`, `doc_id`, `collection_id`, `anchor`, `page`, and `path`; added `SarvamService.get_citation`, `resolve_citation`, `search_knowledge_base`, and `fetch_text_url`; added `GET /api/workspaces/{workspace_id}/messages/{message_id}/citations/{cite_id}` backed by `app/services/citation_resolution.py` (web snippet passthrough; document `citations.get` → KB search matched by file/page/anchor → `citations.resolve` → parsed URL fetch → matched hit content fallback → structured unavailable). Frontend resolves document excerpts on demand with loading/error/retry/unavailable states and per-session cache keyed by message/cite ID.
- Decisions: markers are part of stored message content; only referenced citations are persisted; Ask chat open state is not persisted and ChatPanel remains mounted while closed so streaming continues; citation excerpts are resolved lazily and cached client-side; CSV excerpts render as monospace preformatted text; legacy messages without markers keep a collapsed sources disclosure.
- Tests: backend `uv run pytest` passes (including new marker preservation, no-fallback, unknown-marker, map-outline, split-marker, citation resolution, fallback/mismatch, ownership, and wrapper tests); frontend 96 tests pass (`npm test`); `npm run build` passes.
- Known issues: live Sarvam verification of `citations.resolve`/KB search was not run in this session (unit tests use fakes); `citations.get` may still return 502 and falls back to KB search; existing messages have no markers and show the legacy sources disclosure; the tutor model may still over-cite despite prompt tuning (only referenced markers are returned).
- Files changed: `apps/api/app/services/tutor.py`, `apps/api/app/services/citations.py`, `apps/api/app/services/citation_resolution.py` (new), `apps/api/app/services/sarvam.py`, `apps/api/app/routers/workspaces.py`, `apps/api/app/schemas/workspace.py`, `apps/api/tests/fakes.py`, `apps/api/tests/test_tutor.py`, `apps/api/tests/test_citation_resolution.py` (new), `apps/api/tests/test_sarvam_wrapper.py`, `apps/web/src/types/index.ts`, `apps/web/src/api/client.ts`, `apps/web/src/components/ChatPanel.tsx`, `apps/web/src/components/CitationPopover.tsx` (new), `apps/web/src/components/citations.ts` (new), `apps/web/src/components/MarkdownText.tsx`, `apps/web/src/components/MarkdownText.test.tsx`, `apps/web/src/components/latex.ts`, `apps/web/src/components/BranchPanel.tsx`, `apps/web/src/components/BranchSheet.tsx`, `apps/web/src/components/BranchContent.tsx`, `apps/web/src/components/WorkspaceTopBar.tsx`, `apps/web/src/components/mindMapLayout.ts`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `README.md`, `docs/architecture.md`, `docs/PROGRESS.md`.
- Next: verify citation excerpt resolution against the live dev KB and tune tutor citation behavior with live answers.

### 2026-12-29 — Auto-focus explored branches on click

- `handleSelectNode` in `WorkspacePage` now checks the clicked node's `explored_at`; explored nodes also set `focusedNodeId` and `mapViewMode='focus'`, while unexplored nodes keep the existing select-only behavior and leave the current view (including an existing focus view) unchanged. Explored leaves still land in their parent's focus view via `getFocusView`.
- Updated the selection-vs-focus contract in `AGENTS.md`.
- Tests: added coverage for explored branch/leaf clicks from the whole map, explored child clicks in focus mode, and mobile focus-stack drilling; frontend 100 tests pass (`npm test`); `npm run build` passes.
- Known issues: one full-suite run showed a flaky React Flow `onlyRenderVisibleElements` failure in an existing whole-map test before any click; a rerun passed.
- Files changed: `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `AGENTS.md`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Switch builder to DeepSeek Flash 1214

- Changed the builder default from `deepseekv4.1-flash-1017` to `deepseekv4.1-flash-1214` in settings, Sarvam wrapper defaults, env template, spike fallback, tests, and current docs. Tutor remains `sarvam-105b`; TTS/STT were already `bulbul:v4-flash` / `saaras:v4` and are unchanged.
- Live smoke test against Sarvam passed: builder agent applied with 1214, initial map returned a valid `MapPatch` (6 children), expand returned a valid `MapPatch` (5 children, summary), and a TTS→STT round-trip passed.
- Tests: focused wrapper/provisioning tests pass; full backend suite passes (127 tests) with `SARVAM_BUILDER_MODEL=deepseekv4.1-flash-1214`.
- Decisions: new workspaces use 1214; existing workspaces keep their provisioned builder agent until re-applied (no backfill script yet). Local `apps/api/.env` override was updated to 1214; Vercel env still needs updating if set.
- Known issues: existing workspaces are not backfilled; Vercel `SARVAM_BUILDER_MODEL` must be updated or removed before the next deploy.
- Files changed: `apps/api/app/config.py`, `apps/api/app/services/sarvam.py`, `apps/api/tests/test_sarvam_wrapper.py`, `apps/api/tests/test_provisioning.py`, `apps/api/.env.example`, `apps/api/scripts/spike_sarvam.py`, `README.md`, `AGENTS.md`, `docs/architecture.md`, `docs/deploy.md`, `docs/PROGRESS.md`.
- Next: update Vercel env and deploy; backfill existing builder agents if desired.

### 2026-12-29 — Fix clipped workspace menu

- Moved the `⋯` workspace menu panel (documents + notices) out of the `overflow-x-auto` toolbar group so it is no longer clipped by the top bar; it now renders inside the header anchored with `right-3 top-full`. Added `z-40` to the header so the panel paints above the map, branch panel, and chat overlays, and a separate panel ref so outside clicks still close it.
- Tests: added a WorkspacePage test for opening the menu with documents and notices and asserting the panel is outside the clipped toolbar; frontend 101 tests pass (`npm test`); `npm run build` passes. Verified visually in the browser against a mock API.
- Known issues: none from this change.
- Files changed: `apps/web/src/components/WorkspaceTopBar.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Inline citations in branch digest

- Backend: moved shared cite-marker helpers into `services/citations.py` (`extract_cite_ids`, `strip_cite_markers`, `remove_unknown_cite_markers`, new `rewrite_cite_markers`, `find_citation_for_ref`). Builder instructions and the expand prompt now ask for inline `[cite:<filename/url>]` markers in `target_explanation`, `target_summary`, and `key_points` (sparse, after the supported claim, no Sources list, never in titles/hooks/questions). `apply_expand_patch` resolves marker refs against the turn’s normalized citations, rewrites them to `[cite:<source.id>]` using the existing/new deduped target-node `Source` rows, drops unknown markers, and stores the resolved text; guide messages strip markers. Summary length/truncation ignores marker spans.
- Frontend: removed the collapsible `Sources · N` panel and deleted `BranchSources.tsx`; `BranchDigest` converts node sources to citations (`cite_id = source.id`) and renders superscripts in summary/key points (`InlineText` now accepts citation props) and explanation (`MarkdownText`), opening the existing citation popover/sheet on click. `buildDigestSpeech` strips cite markers before TTS.
- Decisions: no DB migration (markers live in existing text/JSONB fields); only future expansions get branch citations — old explored nodes are not backfilled and will show no citations (per request); legacy chat `Sources (N)` disclosure is unchanged.
- Tests: backend `test_expansion.py` passes including marker resolution/unknown-marker/summary-length coverage; frontend 103 tests pass (`npm test`); `npm run build` passes.
- Known issues: old explored nodes have no markers and therefore no visible branch sources; marker refs are matched to the first citation alias, so multiple page citations for the same filename are not distinguished by inline markers; live Sarvam builder behavior with the new prompt was not verified in this session.
- Files changed: `apps/api/app/services/citations.py`, `apps/api/app/services/tutor.py`, `apps/api/app/services/citation_resolution.py`, `apps/api/app/services/recap.py`, `apps/api/app/services/sarvam.py`, `apps/api/app/services/expansion.py`, `apps/api/tests/test_expansion.py`, `apps/web/src/components/BranchDigest.tsx`, `apps/web/src/components/BranchContent.tsx`, `apps/web/src/components/BranchSources.tsx` (deleted), `apps/web/src/components/MarkdownText.tsx`, `apps/web/src/components/MarkdownText.test.tsx`, `apps/web/src/components/branchDigestHelpers.ts`, `apps/web/src/components/branchDigestHelpers.test.ts`, `apps/web/src/pages/WorkspacePage.test.tsx`, `AGENTS.md`, `docs/PROGRESS.md`.
- Next: verify live builder inline-citation behavior on a new expansion and tune prompt wording if needed.

### 2026-12-29 — Unified sources modal and document removal

- Frontend: replaced the top-bar `Add source` button and `⋯` workspace menu with one `Sources` button showing the document count. It opens `SourcesModal`, which combines the upload form, document list (filename, size, status, failure message), inline delete confirmation, and the notices that used to live in the `⋯` menu. The modal stays open after upload/delete and updates from existing workspace polling; it can be opened while a job runs, but add/remove controls are disabled until the workspace is `ready` and no job is active. Removed `AddSourceModal` and the old menu/outside-click logic.
- Backend: added `DELETE /api/workspaces/{workspace_id}/documents/{document_id}`, which validates ownership, workspace readiness, and no active job, then enqueues a non-fatal `delete_document` job (`202 {job_id}`). The worker deletes the Sarvam KB file (treating `NotFoundError` as success), removes the `documents` row, cleans up any staged file best-effort, and records a `source_deleted` notice. The workspace mode, KB, agents, tutor session, map nodes, messages, and stored source titles/quotes are unchanged; `sources.document_id` becomes null via the existing FK. Added `SarvamService.delete_document` and extended `FakeSarvamService`.
- Decisions: deletion is asynchronous through the existing worker queue (consistent with `add_document` and safe to retry); no map rebuild and no DB migration; the modal is split into `SourcesModal`, `SourceUploadSection`, and `SourceDocumentList`.
- Tests: backend 133 tests pass (`uv run pytest`); frontend 110 tests pass (`npm test`); `npm run build` passes.
- Known issues: live Sarvam KB file deletion was not exercised in this session (unit tests use fakes); historical citations for a removed document can no longer resolve an excerpt and fall back to the unavailable state.
- Files changed: `apps/api/app/routers/workspaces.py`, `apps/api/app/services/documents.py`, `apps/api/app/services/jobs.py`, `apps/api/app/services/sarvam.py`, `apps/api/app/worker.py`, `apps/api/tests/fakes.py`, `apps/api/tests/test_sarvam_wrapper.py`, `apps/api/tests/test_delete_document.py` (new), `apps/web/src/api/client.ts`, `apps/web/src/components/SourcesModal.tsx` (new), `apps/web/src/components/SourceUploadSection.tsx` (new), `apps/web/src/components/SourceDocumentList.tsx` (new), `apps/web/src/components/AddSourceModal.tsx` (deleted), `apps/web/src/components/WorkspaceTopBar.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/components/SourcesModal.test.tsx` (new), `apps/web/src/pages/WorkspacePage.test.tsx`, `README.md`, `AGENTS.md`, `docs/architecture.md`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Auto-height whole-map nodes

- Whole-map overview cards now use `min-h-[72px]` instead of a fixed `72px` height, and the title is no longer clamped, so long branch titles wrap and show in full. Focus-mode cards are unchanged.
- Added `OverviewNodeMeasurer`, which renders off-screen overview cards at the same width, measures their real heights before paint and on resize/font changes, and feeds those heights into `layoutWholeMap`. Dagre now spaces variable-height nodes without overlap, and React Flow nodes use the measured height. The whole-map fit key includes measured heights so the camera refits when card heights change.
- Measurement cards omit interactive semantics and node test IDs; existing whole-map text assertions now scope to the visible node cards.
- Decisions: keep the overview width fixed at `184px`; let height grow without a cap; use DOM measurement rather than text-length estimates so wrapping, non-Latin scripts, and KaTeX titles measure accurately.
- Tests: added measurement and variable-height layout coverage; frontend 114 tests pass (`npm test`); `npm run build` passes.
- Known issues: overview cards render twice (visible + hidden measurement layer), and a font-load height change can trigger one relayout/refit after first paint.
- Files changed: `apps/web/src/components/NodeCard.tsx`, `apps/web/src/components/NodeCard.test.tsx`, `apps/web/src/components/OverviewNodeMeasurer.tsx` (new), `apps/web/src/components/WholeMapView.tsx`, `apps/web/src/components/WholeMapView.test.tsx` (new), `apps/web/src/components/wholeMapLayout.ts`, `apps/web/src/components/wholeMapLayout.test.ts`, `apps/web/src/pages/WorkspacePage.test.tsx`, `docs/PROGRESS.md`.
- Next: visually verify a whole map with very long titles in the browser.

### 2026-12-29 — Remove the recap feature

- Removed the recap feature end to end: deleted `app/services/recap.py` (summary + recall questions generation), the `recap` worker handler and non-fatal job handling, `POST /api/workspaces/{id}/recap`, `RecapRead` and `WorkspaceSnapshot.recap`, the top-bar `Recap` button and its progress/error/retry UI, the `RecapDisclosure`/recall-questions card, `requestRecap`, `RecapRecord`, and the recap frontend tests. Dropped `messages.kind` (only ever used for recap) from the `Message` model and `MessageRead`.
- Added migration `5a7c9e1f3b62`: deletes existing `kind='recap'` messages, deletes queued/running `recap` jobs (so they cannot fail as an unknown job type and mark a workspace `error` after deploy), and drops `messages.kind` (downgrade re-adds the nullable column). Applied to Neon `dev`.
- Updated README, `docs/architecture.md`, and `AGENTS.md` current-state references.
- Decisions: remove the whole recap feature including stored recap messages; leave completed/failed `recap` job rows as history (their `result` JSONB still holds the old recap text); keep `SarvamService` tutor session methods unchanged.
- Tests: backend 125 tests pass (`uv run pytest`); frontend 110 tests pass (`npm test`); `npm run build` passes.
- Known issues: existing recap data in completed/failed `jobs.result` rows is not deleted; migration `5a7c9e1f3b62` still needs to be applied to Neon `main` before the next production deploy.
- Files changed: `apps/api/app/models/message.py`, `apps/api/app/routers/workspaces.py`, `apps/api/app/schemas/workspace.py`, `apps/api/app/services/jobs.py`, `apps/api/app/services/recap.py` (deleted), `apps/api/app/worker.py`, `apps/api/alembic/versions/5a7c9e1f3b62_remove_recap_feature.py` (new), `apps/api/tests/test_recap.py` (deleted), `apps/web/src/api/client.ts`, `apps/web/src/types/index.ts`, `apps/web/src/components/WorkspaceTopBar.tsx`, `apps/web/src/components/StatusOverlay.tsx`, `apps/web/src/components/BranchContent.tsx`, `apps/web/src/components/BranchPanel.tsx`, `apps/web/src/components/BranchSheet.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `README.md`, `AGENTS.md`, `docs/architecture.md`, `docs/PROGRESS.md`.
- Next: commit the changes; apply migration `5a7c9e1f3b62` on Neon `main` before the next production deploy.

### 2026-12-29 — Library landing page redesign and workspace rename

- Frontend: rebuilt `/` (`LibraryPage`) as a responsive landing page with a sticky brand header, a hero with an illustrated learning-map preview, a three-step “How Anveshan works” guide (create, explore, ask/sources), and a “Your workspaces” section with count, search, clear-search state, loading skeletons, empty state, and error/retry state.
- Extracted the page-mode layout out of `WorkspacesSidebar`; the sidebar is now overlay-only and shares `useWorkspaceLibrary`, `WorkspaceCard`, `RenameWorkspaceDialog`, and `DeleteWorkspaceDialog` with the landing page. `WorkspaceCard` shows workspace metadata and icon-only rename (pencil) and delete (trash) actions with accessible labels; delete still uses the existing confirmation dialog.
- Added `RenameWorkspaceDialog`: prefilled title, 300-character limit, trimmed non-empty validation, Enter to save, Escape/backdrop/cancel to close, inline API errors, and saving state. The dialog calls the existing `PATCH /workspaces/{id}` title endpoint; no backend, schema, or migration changes were needed. Rename is available from library cards, the overlay sidebar, and a pencil button beside the title in `WorkspaceTopBar`; successful renames update the local list or workspace snapshot without a reload.
- Decisions: the getting-started guide stays visible as a compact section for all users; workspace rename is a dialog rather than inline editing; icons are inline SVGs matching the existing top-bar trash icon (no icon dependency).
- Tests: added `RenameWorkspaceDialog.test.tsx`, expanded `LibraryPage.test.tsx` (guide, empty state, filtering/no-results, rename, delete), and added a `WorkspacePage` test for header rename; frontend 118 tests pass (`npm test`); `npm run build` passes. Verified desktop and mobile landing layouts and the rename flow in the browser against a mock API.
- Known issues: none from this change.
- Files changed: `apps/web/src/pages/LibraryPage.tsx`, `apps/web/src/pages/LibraryPage.test.tsx`, `apps/web/src/components/LibraryHero.tsx` (new), `apps/web/src/components/HowItWorks.tsx` (new), `apps/web/src/components/WorkspaceCard.tsx` (new), `apps/web/src/components/RenameWorkspaceDialog.tsx` (new), `apps/web/src/components/RenameWorkspaceDialog.test.tsx` (new), `apps/web/src/hooks/useWorkspaceLibrary.ts` (new), `apps/web/src/components/WorkspacesSidebar.tsx`, `apps/web/src/components/WorkspaceTopBar.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `AGENTS.md`, `README.md`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — Branch header layout, icon actions, and bottom view toggle

- Frontend: rearranged the selected-branch header in both `BranchPanel` and `BranchSheet` so the branch label, `Explored`/`Go deeper` badges, and close/collapse button share the top row; the title now gets its own full-width, unclamped wrapping row. Added inline SVG icons to `Listen` (`SpeakerButton`), `Explore this branch`, and the bottom `Focus`/`Whole map` toggle, with no icon dependency.
- Removed the `Focus` button and focus-related props from both branch components. `WorkspacePage` now routes view-mode changes through `handleViewModeChange`: clicking `Focus` centers the currently selected branch (including recentering an already-active focus view), while `Whole map` keeps the selection highlighted. Leaf focus behavior is unchanged.
- Decisions: mobile keeps no extra Focus control (the bottom toggle stays hidden below `640px`); phones move focus by selecting an explored branch or exploring a branch.
- Tests: added coverage for the unclamped header layout, icon actions, whole-map/Focus switching, and recentering a selected branch; updated focus and mobile scroll tests. Frontend 120 tests pass (`npm test`); `npm run build` passes.
- Known issues: on phones below `640px`, selecting an unexplored branch does not recenter it because the bottom toggle is hidden.
- Files changed: `apps/web/src/components/icons.tsx` (new), `apps/web/src/components/BranchPanel.tsx`, `apps/web/src/components/BranchSheet.tsx`, `apps/web/src/components/MapToolbar.tsx`, `apps/web/src/components/SpeakerButton.tsx`, `apps/web/src/pages/WorkspacePage.tsx`, `apps/web/src/pages/WorkspacePage.test.tsx`, `AGENTS.md`, `docs/PROGRESS.md`.
- Next: commit the changes.

### 2026-12-29 — 2-minute Playwright demo video

- Added `demo/`: a reproducible capture pipeline (`record.mjs`, `preseed.mjs`) plus voiceover (`make-voice.mjs`), original music (`make-music.py`), captions (`make-subs.mjs`), chapter-label overlays (`overlays/make-labels.mjs`), outro page, and `build.mjs`.
- Recorded real interactions against the live app with Playwright Chromium at 1920×1080: fresh workspace creation via the UI (Both mode, uploaded notes, real provisioning status), whole-map zoom, Active recall focus/digest, live testing-effect branch expansion, Ask streaming with inline citations and source popover, Listen/Stop audio, Sources modal, and library sidebar. Injected a visible cursor, click ripples, and focus rings into the page for legibility.
- Produced `demo/anveshan-demo.mp4` (2:00, 1920×1080, 30 fps, H.264/AAC, about −16 LUFS), `demo/anveshan-demo.srt`, and `demo/anveshan-demo-thumbnail.jpg`. Added `demo/README.md` with rebuild instructions.
- Decisions: keep all product frames as real live-app capture (no mock UI or AI-generated screens); time-compress the real map-building and branch-research waits with fades; use `edge-tts` (`en-IN-NeerjaExpressiveNeural`) for voiceover and a synthesized ambient pad at low volume; bundle Noto Sans for captions/labels; keep raw takes, session cookies, and audio intermediates gitignored. Temporary recording workspaces are isolated by anonymous cookies.
- Known issues: live document-citation resolution still returns “Excerpt unavailable for this source” in the citation popover; the demo shows the citation linkage and source metadata rather than a resolved excerpt. Recording uses a hardcoded local Chromium 1259 path unless `CHROME_PATH` is set.
- Files changed: `demo/**` (new), `docs/PROGRESS.md`.
- Next: review the video, then commit; optional follow-up is a vertical 9:16 cut.

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
