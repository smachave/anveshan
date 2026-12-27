# Progress

## Current status

- **Phase:** Phase 5 — Polish, Recap, and Vercel Deployment (complete)
- **Production URL:** https://anveshan-livid.vercel.app
- **Vercel project:** `anveshan` (team `saurabh-20a5`, Hobby plan)
- **Worker daemon:** `worker`, 1 instance in `sin1`, status `ready`
- **Demo workspace:** https://anveshan-livid.vercel.app/workspaces/2a79ef7b-46b8-4679-b791-6bcff2ae4421 (12 nodes, 61 sources; cookie jar in gitignored `apps/api/scripts/.demo_session.json`)
- **Next step:** MVP complete. Follow-up work: UI localization, all 22 languages, quiz/spaced repetition, sharing, real auth.

## Completed

- Product concept and architecture agreed.
- Locked stack: React + Vite + TypeScript, FastAPI + SQLAlchemy + Alembic, Neon Postgres, Vercel deployment.
- Locked auth: anonymous signed cookie for the demo.
- Locked languages: 11-language set for content/voice; English UI.
- Locked agents: per-workspace `builder` + `tutor`, both attached to the workspace KB.
- Plan written in `docs/plan/`.
- Phase 0 spike script implemented at `apps/api/scripts/spike_sarvam.py` (KB/agent provisioning, critical KB file-add test, `MapPatch` structured output, web/hybrid builders, tutor streaming, STT/TTS, cleanup).
- Offline validation passed: `python apps/api/scripts/spike_sarvam.py --dry-run`; `MapPatch` schema is 2,186 bytes and agent settings match the plan.
- Phase 0 live run completed (~119s); all created sessions, agents, and the KB were deleted (`all_deleted: true`).
- Critical KB file-add test **PASS**: same tutor session saw document B after it became `ready` (~2.7s); no agent version change; no session reset; fallback not needed.
- `sarvam-105b` `MapPatch` structured output was unreliable (nullable fields returned as string `"null"`; expand failed with a schema validation error/retry loop hitting `max_tokens_per_turn`). Fallback `deepseekv4.1-flash-1017` passed initial and expand; builder model changed to `deepseekv4.1-flash-1017`.
- Citations recorded: `data-citations` stream events (KB `type: "kb"`, web `type: "web"`), `data-output.data.citations` for some structured KB turns; `turns.get().output_citations` is null for non-structured tutor/web/hybrid turns.
- STT `saaras:v4` accepted WAV and browser WebM/Opus directly; TTS `bulbul:v4-flash` worked for English/Hindi and all 11 default speakers.
- `docs/plan/phase-0-findings.md` updated with live results, payload shapes, timings, decisions, and Phase 1 handoff notes.
- `docs/plan/00-overview.md` updated with builder model, default TTS speakers, KB file-add behavior, and Sarvam integration notes.
- `.gitignore` added for `.env`, spike state/results, and generated artifacts.

### Phase 1 — Foundation

- Repo scaffold: `apps/api` (FastAPI, SQLAlchemy 2.0, Alembic, worker, tests, Dockerfile, `pyproject.toml`) and `apps/web` (React + Vite + TypeScript + Tailwind + React Router), root `README.md`, `.gitignore`.
- Neon `dev` branch created (`br-bold-feather-br39hilc`) from `main`; pooled/direct connection strings written to `apps/api/.env` (not committed).
- All 10 tables implemented (`users`, `workspaces`, `documents`, `nodes`, `sources`, `messages`, `sarvam_sessions`, `jobs`, `workspace_events`, `map_events`) with partial unique indexes for one active tutor session and one active job per workspace.
- Initial Alembic migration `e0118185aab6` generated and applied to the Neon `dev` branch; tables and indexes verified.
- FastAPI foundation: Pydantic settings, sync SQLAlchemy engine/session using `psycopg` v3, `SessionMiddleware` anonymous cookie auth (`anveshan_session`, HttpOnly, SameSite=Lax, Secure in production), `GET /api/health`.
- Auth scoping: `get_current_user` creates/loads a `users` row from the signed cookie; every workspace query filters by `user_id`; other users' workspaces return `404`.
- Storage abstraction (`Storage` protocol + `LocalStorage`) with path-traversal protection.
- Postgres-backed job queue and worker: `SELECT ... FOR UPDATE SKIP LOCKED` claiming, `running`/`done`/`failed` transitions, retry with exponential backoff, unrecoverable failure handling, SIGTERM graceful stop, 1s idle poll, `python -m app.worker` entrypoint with `--once`.
- Sarvam wrapper `app/services/sarvam.py` for KB, agents, sessions/turns, STT/TTS; builder/tutor `AgentSpec` builders with plan settings and `MapPatch` output schema.
- Idempotent `bootstrap_workspace` provisioning: KB + document upload for document/hybrid, builder/tutor agents with KB binding and web search for web/hybrid, active tutor session with `end_user_id`, statuses `queued → provisioning → provisioned`, error state on failure.
- API endpoints: `POST/GET /api/workspaces`, `GET/PATCH/DELETE /api/workspaces/{id}` (snapshot includes workspace, documents, nodes, messages, active job, notices, active session); `documents`/`expand`/`ask` stubs return `501`.
- Frontend: library page (empty state + workspace cards), new-workspace modal (Document/Web/Both tabs, file dropzone, concept input, 11-language picker, validation), workspace page (title, mode, language, status, provisioning progress, IDs, documents, notices, 1.5s polling).
- Tests: 26 backend tests pass (auth scoping, job claiming/retries, storage, workspace validation for all modes, provisioning with mocked Sarvam for document/web/hybrid + idempotency + failures, Sarvam wrapper); 9 frontend tests pass; `npm run build` passes.
- Live verification: API + worker + Vite UI ran against real Sarvam; document, web-only, and hybrid workspaces all reached `provisioned` with expected KB/agent/session IDs; a document workspace was created through the browser UI and reached `provisioned`; cookie isolation verified; all created Sarvam resources and DB rows cleaned up via `DELETE /api/workspaces/{id}`.

### Phase 2 — Ingestion and Initial Map

- `MapPatch` schema (`SourceRef`, `ChildBranch`, `RootInfo`, `MapPatch`) with `extra="forbid"` and length limits; SDK `output_schema(MapPatch)` validates it under the server's allowed-keyword/16 KB rules (test asserts < 16 KB).
- `validate_initial_patch` enforces `action="initial"`, null `target_node_id`/`target_explanation`, present `root`, empty `key_points`, 3–6 children; normalizes whitespace, drops duplicate child titles (case-insensitive) and children matching the root title, and normalizes suggested questions/source refs.
- Document outline: `SarvamService.get_parsed_markdown` calls `knowledge_bases.files.markdown(kb_id, file_id)` and fetches the signed URL; `build_outline` keeps headings + first sentence per section, capped at 10,000 chars; stored in `documents.parsed_outline` as `{text, char_count, truncated}`. Failures are logged and the job continues with the KB alone.
- Initial map generation in `bootstrap_workspace`: sets `building_map`, creates a fresh builder session, builds the initial prompt (title, mode, target language, user prompt, document filenames/outlines, mode-specific source instructions, no explanations/grandchildren), calls `run_structured_turn`, validates, and persists atomically: root (`depth=0`, `origin=root`), 3–6 children (`depth=1`, origin based on mode/citations), verified sources on root and each branch, `map_events` (`initial_map`), assistant guide message, `graph_version=1`, status `ready`. Builder session is deleted best-effort after the turn.
- `SarvamService.run_structured_turn` collects structured output from stream `data-output` and `turns.get().structured_output`, and citations from `data-citations` events, `data-output.data.citations`, and `turns.get().output_citations`; reports `output_errors`, `output_skipped`, `output_note`, and `data-turn-limit`.
- Citation normalization: web if a valid http(s) URL is present (malformed URLs dropped), document otherwise; matches documents by `fileId`/`docId`/path/filename; document source title uses the matched uploaded filename (fixes generic `content.md` labels); location stores page/anchor; quote stores snippet. Sources are attached to root and each branch (MVP), `verified=true`.
- Added `nodes.suggested_questions` JSONB column (Alembic migration `1e0e30688b33`, applied to Neon `dev`) so each node persists its suggested questions.
- Snapshot now includes `sources` and `node_count`; `GET /api/workspaces` includes `node_count`; added `POST /api/workspaces/{id}/retry` (202, re-enqueues `bootstrap_workspace` for `error`/legacy `provisioned` workspaces; 409 if an active job exists; 400 otherwise).
- Frontend: React Flow canvas (`@xyflow/react` + `dagre`) with custom root/branch `MindMapNode` (title, hook, source count, explored badge, disabled Explore button), left-to-right layout, `fitView`, `Controls`, `MiniMap`, `Background`; `WorkspaceHeader` (title, status, mode, language selector via PATCH, explored/total, disabled Add source/Recap); `GuidePanel` (workspace overview or selected node title/hook/suggested questions, explanation/key-points placeholder, sources); `WorkspacePage` polling every 1.5s while queued/provisioning/ingesting/building_map, loading messages (“Reading your document…”, “Building your starting map…”, “Researching the topic…”), error/retry, empty state, reload restore; `LibraryPage` cards show node count and last updated.
- Tests: 48 backend tests pass (initial patch validation, outline, citation normalization, initial map persistence, failed/invalid/skipped builder leaves no partial nodes, retry then success, outline failure fallback, retry endpoint, structured turn citation collection, parsed markdown fetch); 12 frontend tests pass (canvas renders root/branches, selection updates guide panel, loading/polling, reload restore, error/retry, empty state); `npm run build` passes.
- Live E2E (real Sarvam + Neon dev + worker): document, web-only, and hybrid all reached `ready`; document total 30.15s (builder 8.28s, 5 nodes, 4 branches, 25 sources), web total 22.07s (builder 11.99s, 7 nodes, 6 branches, 112 sources), hybrid total 38.01s (builder 20.68s, 6 nodes, 5 branches, 102 sources, both document and web sources/origins). All maps max depth 1 (no grandchildren), branches had title/hook/suggested questions, reload returned the same map, and cleanup returned 204 for all three workspaces.
- Live citation/API findings: `knowledge_bases.files.markdown` returned `404 CHAT_NOT_FOUND` for both TXT and PDF files (with and without `agent_id`), so `parsed_outline` stayed null and the builder used the KB alone; document-mode `data-output.data.citations` were `kb-tree` entries with label `content.md` and path `<filename>/content.md` (normalized to the uploaded filename); web citations arrived in `data-citations`; hybrid had both KB and web citations; `turns.get().output_citations` remained null for web/hybrid.

### Phase 3 — Branch Expansion and Follow-ups

- Backend: `POST /api/workspaces/{id}/expand` (`{node_id, question?}`) validates ownership/node/status, returns `202 {job_id}`, `404` for unknown nodes, `400` when not `ready`, and `409` with the active job ID when a job is running (also handles the enqueue race via `IntegrityError`). Enqueues `expand_node` with `max_attempts=2` (retry once).
- `app/services/expansion.py`: `validate_expand_patch` enforces `action="expand"`, matching `target_node_id`, `root=null`, non-empty explanation, max 5 key points, max 5 children, drops empty/duplicate/parent/existing-child titles, forces children empty at depth 5 or zero budget, truncates to remaining budget (80-node cap). `build_expand_prompt` includes workspace/mode/language, target title/hook/ID, ancestor path, existing child titles, question, depth, and remaining budget. `expand_node` creates a fresh builder session, runs the structured turn, validates, and persists atomically: updates target explanation/key points/suggested questions/`explored_at`, inserts children with `depth+1` and `created_by_job_id`, attaches deduped verified sources (per-child refs matched when reliable, otherwise all turn citations), creates `expand_node` map event, user message when a question was asked, assistant guide message, and increments `graph_version`. Idempotent on retry via `job.result` and `created_by_job_id` checks.
- Expand failures are non-fatal: the job retries once, then fails while the workspace stays `ready`; a workspace notice is added and the map is untouched. Snapshot now includes `last_job` so the UI can show the failed expansion and retry it. `StructuredTurnResult` now captures `usage`.
- Worker registers `expand_node`; `execute_job` treats `expand_node` failures as non-fatal (`NON_FATAL_JOB_TYPES`).
- Frontend: full `GuidePanel` with Markdown explanation rendering (`MarkdownText`), key points, sources, clickable suggested-question chips that prefill the follow-up input, “Explore this branch” button, “Go deeper” state, “Deepest level reached” notice at depth 5, follow-up form calling `/expand`, progress indicator (“Researching this branch…”), disabled controls while a job is active, and error/retry UI. `MindMapNode` has an enabled Explore button, spinner while expanding, and new-node highlight animation. `MindMapCanvas` fits the view to the target node and new children after expansion. `WorkspacePage` polls while `active_job` exists, keeps the target selected, highlights new nodes for 4s, and handles 409/API errors.
- Tests: 66 backend tests pass (18 new expansion tests covering validation, endpoint 202/404/400/409, atomic persistence, failure/retry, idempotency, source dedupe, depth 5, and 80-node budget); 19 frontend tests pass (7 new covering explored panel, follow-up + progress + new node highlight, error/retry, suggested-question prefill, Explore buttons, depth 5); `npm run build` passes.
- Live E2E (real Sarvam + Neon dev): document workspace initial map 27.59s (5 nodes, 4 branches, 20 sources). Explore branch: 14.13s total (builder 11.02s), 4 children, 7 citations, usage input 43,997 / cached 41,216 / output 1,579 / web 0. Follow-up on a leaf child: 13.43s total (builder 10.96s), 4 children, 5 key points, 3 citations, usage input 28,602 / cached 26,496 / output 1,138 / web 0. Second expand while active returned `409` with the active job ID. All created Sarvam sessions/agents/KB and DB rows were cleaned up.
- Live findings: the builder did not return 0 children for a simple one-sentence follow-up (it added 4 sub-topics), so “0 children when no new sub-topic” is not reliably respected; document citations dedupe by `(kind, url/title, quote)` collapses multiple page citations with no quote into one source per node; per-child source refs matched reliably in the live run (each child got 1 document source) while the target kept its existing sources; `knowledge_bases.files.markdown` still returns `404 CHAT_NOT_FOUND`.

### Phase 4 — Tutor Chat, Session Reset, and Voice

- Backend: `app/services/tutor.py` (active tutor session lookup/creation/retirement/restart, compact seed summary from the last 8 messages + map outline, tutor prompt with workspace/mode/language/node context, SSE streaming with `delta`/`done`/`error`, streaming-safe `[cite:<id>]` marker stripping, citation normalization and resolution of reused `cite_id`s from prior assistant messages, persistence of user/assistant messages, no partial assistant message on error/disconnect). `app/services/documents.py` (`add_document` job, file type/size validation, upload to an existing KB without restart, web-only → hybrid KB create/attach + agent redeploy + tutor session restart, idempotent retry, non-fatal failure handling). `app/services/voice.py` (Markdown stripping for TTS). `app/routers/voice.py` (`POST /api/voice/transcribe`, `POST /api/voice/speak`). `POST /api/workspaces/{id}/ask` and `POST /api/workspaces/{id}/documents` implemented; worker registers `add_document`; `add_document` is non-fatal and adds a notice on failure.
- Frontend: `ChatPanel` (streaming chat bubbles, Markdown, citation chips, node context chip with clear, disabled while a map job is running or a tutor turn is streaming, error/retry), `SpeakerButton` (TTS playback with loading/playing/error states, stops previous audio), `useVoiceRecorder` (MediaRecorder push-to-talk, elapsed timer, 60s auto-stop, transcription into input without auto-send, permission/STT errors), `AddSourceModal` (dropzone, validation, upload progress), session reset banner with client-side localStorage dismissal, enabled “Add source” button, speaker button on guide explanations, chat wired into `GuidePanel`; language selector updates `language_code` + `tts_speaker`.
- Tests: 88 backend tests pass (22 new: tutor session lifecycle/seeding/streaming/citations/errors, add-document existing KB/web→hybrid/idempotency/failure, STT/TTS endpoints); 28 frontend tests pass (9 new: streaming chat, node context, session reset banner, push-to-talk + permission error, speaker playback/loading, guide explanation speaker, language selector, add source modal); `npm run build` passes.
- Live E2E (real Sarvam + Neon dev): document bootstrap 20.74s (5 nodes, 5 sources); general tutor chat 13.29s (1 citation, messages persisted); node-context chat 6.86s (`node_id` persisted on both messages); add second document to existing KB 7.55s (session unchanged, epoch unchanged, 2 documents ready) and follow-up about the new document 5.3s (correct answer, 1 citation); web-only → hybrid first document 10.79s (KB attached, mode hybrid, session restarted, epoch incremented, `session_restarted` notice, seed summary 1,354 chars) and first post-restart question 5.64s (correct answer); TTS English 3.45s / 162,332 bytes WAV, Hindi 2.2s / 197,612 bytes WAV; STT English 1.73s exact transcript; cleanup returned 204 for both workspaces.
- Live findings: `knowledge_bases.files.markdown` still returns `404 CHAT_NOT_FOUND` (outline fetch logs a warning and continues); tutor streaming citations arrived in `data-citations` and were normalized to document sources; the first post-restart turn used seed context and answered from the newly added document; `[cite:<id>]` markers were stripped from streamed and persisted text.

### Phase 5 — Polish, Recap, and Vercel Deployment

- Recap feature: `POST /api/workspaces/{id}/recap` (202 `{job_id}`, 400 when not ready or no explored branches, 409 when a job is active, 404 for other users) enqueues a non-fatal `recap` job (`max_attempts=2`). `app/services/recap.py` gathers explored nodes (title, hook, key points, explanation), calls the tutor agent in a fresh session with a strict Markdown prompt (`## Summary` + 3 recall questions), strips `[cite:<id>]` markers, normalizes citations, stores an assistant message with `kind="recap"` (Alembic migration `9b2f4c7a1d10` adds `messages.kind`), and returns the recap in the workspace snapshot (`recap: {message_id, content, summary, recall_questions, created_at}`). Failed recaps leave the workspace `ready` and add a notice.
- Frontend recap: enabled Recap button in `WorkspaceHeader` (disabled until a branch is explored or while a job runs), recap progress state, error/retry banner, `RecapCard` in `GuidePanel` with Markdown summary, speaker button, and collapsible recall questions.
- Polish: mobile Map / Guide / Chat tabs below `lg` with an `OutlineList` fallback for React Flow; `useMediaQuery` hook; Noto Sans + script-specific Noto fonts (Bengali, Devanagari, Gujarati, Gurmukhi, Kannada, Malayalam, Oriya, Tamil, Telugu) loaded in `index.html`; node text wrapping; global `:focus-visible` styles and reduced-motion support; aria labels on nodes/buttons; `onlyRenderVisibleElements` on React Flow; connection-error banner with retry; client-side file validation in `NewWorkspaceModal`; loading/error/empty states retained and extended.
- Vercel: `vercel.json` with `services.web` (Vite SPA fallback), `services.api` (FastAPI `app.main:app`), top-level `/api/*` → `api` and catch-all → `web` rewrites, and `daemons.worker` (`apps/api/Dockerfile`, `python -m app.worker`, 1 instance in `sin1`, 60s termination grace). API service region set to `sin1` via project `resourceConfig.functionDefaultRegions`.
- Storage: `VercelBlobStorage` in `app/services/storage.py` using the synchronous `vercel-blob` Python SDK (`put_blob`/`get_blob`/`delete_blob`, private access, overwrite enabled); `make_storage()` selects Blob when `BLOB_READ_WRITE_TOKEN` is set, requires it in production, and uses `LocalStorage` in development. Added `vercel-blob>=0.6` to `pyproject.toml`. Production document uploads are capped at 4 MB (Vercel Function body limit 4.5 MB); development remains 20 MB; `validate_document_upload` now also runs on workspace creation.
- Worker container fix: `config.py` no longer assumes `API_DIR.parents[1]` exists (the container app lives at `/app`); worker and API suppress `httpx2`/`httpcore2` request logs.
- Neon production: migrated `main` branch to `9b2f4c7a1d10`; verified all 10 tables, partial unique indexes (`uq_jobs_active_per_workspace`, `uq_nodes_workspace_parent_title`, `uq_sarvam_sessions_active_tutor_per_workspace`), and `messages.kind`.
- Vercel env vars set for Production: `SARVAM_API_KEY`, `DATABASE_URL` (pooled main), `DATABASE_URL_DIRECT` (direct main), `SESSION_SECRET`, `APP_ENV=production`, `BLOB_READ_WRITE_TOKEN` (private Blob store `anveshan-uploads` in `sin1`), `BLOB_ACCESS=private`, `SARVAM_BUILDER_MODEL`, `SARVAM_TUTOR_MODEL`.
- Deployment: `vercel --prod --yes` succeeded (final deployment `dpl_4trBLdy96wPeE5qV2tzaLxxWqjbs`); production URL https://anveshan-livid.vercel.app; API function built in `sin1`; worker daemon `ready` with 1/1 instance alive in `sin1`. Vercel Services and Daemons worked on the Hobby plan; no fallback needed. Local `vercel build` failed on Windows with an EPERM symlink error in the Vercel CLI cache, so deployment used remote build via `vercel --prod`.
- Production smoke test passed end-to-end: health 200; document workspace created with a PDF (initial map 6 nodes, max depth 1); branch expansion (3 children, explored); follow-up expansion (12 nodes); tutor SSE chat (247 chars, done event); recap (360-char summary, 3 recall questions); TTS 148,220-byte WAV; STT exact transcript; second document added to existing KB (`session_will_restart=false`, 2 ready documents); reload persisted 12 nodes, 7 messages, recap, 12 sources. Neon production rows verified (workspace, 2 documents, 12 nodes, 12 sources, 7 messages, 5 jobs, 1 active tutor session, 4 workspace events, 3 map events, 1 recap message). Vercel runtime errors: none.
- Demo seed: `apps/api/scripts/seed_demo.py` creates/reuses a demo workspace through the public API, expands the first branch, and prints the URL + cookie instructions; idempotent via gitignored `apps/api/scripts/.demo_session.json` (`--force` recreates). Seeded production demo workspace `2a79ef7b-46b8-4679-b791-6bcff2ae4421` (12 nodes, 61 sources).
- README updated with local setup, tests, production deployment steps, architecture summary, demo seed, and known limitations.
- Tests: 100 backend tests pass (8 new recap tests + 4 new storage tests); 33 frontend tests pass (5 new recap/mobile tests); `npm run build` passes.

### Follow-up — Focus view polish

- Leaf nodes are no longer isolated in the focus view. Selecting a leaf keeps it selected for the Guide/Chat panel but centers its parent, with the leaf highlighted as one of the parent's children. Root-only and orphan leaves still center themselves because they have no parent view.
- Expanding a leaf keeps the parent centered while the job runs; once children arrive, the leaf becomes the new focus automatically. Failed expansions leave the parent view in place and keep the error/retry state on the selected leaf.
- Removed the horizontally scrolling breadcrumb strip from the map toolbar. The “Parent: …” button remains for upward navigation, with whole-map/outline navigation unchanged.
- Focus changes now refit the viewport through `getFocusFitKey` (effective focus + ordered children), with animated `fitView` easing. Selection-only changes do not refit.
- Added focus-map transitions: surviving nodes glide between center/child positions, newly mounted nodes fade/scale in, edges fade in, and the mobile stack has a subtle enter animation. All respect `prefers-reduced-motion`.
- Files: `apps/web/src/components/mindMapLayout.ts`, `FocusMapView.tsx`, `FitViewOnChange.tsx`, `MindMapNode.tsx`, `MobileFocusStack.tsx`, `WholeMapView.tsx`, `MapToolbar.tsx`, `apps/web/src/index.css`, and related tests.
- Tests: 57 frontend tests pass (`npm test`); `npm run build` passes.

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
| Builder model | `deepseekv4.1-flash-1017` (Phase 0: `sarvam-105b` unreliable for `MapPatch`) |
| Tutor model | `sarvam-105b` |
| TTS speakers | 11-language defaults in `00-overview.md` / `phase-0-findings.md` |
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
| Expand failure visibility | Snapshot includes `last_job`; failed `expand_node` jobs add a workspace notice and show error/retry in the guide panel |
| Expand source dedupe | Per node by `(kind, url/title, quote)`; per-child `source_refs` matched when reliable, otherwise all turn citations |
| Expand idempotency | Check `job.result` and children with `created_by_job_id == job.id` before inserting |
| Markdown rendering | Lightweight `MarkdownText` component (no new dependency) |
| Tutor session seeding | `seed_summary` stored on the new session; prepended only on the first turn (no assistant message after `session.created_at`) |
| Tutor citations | Collect `data-citations`; resolve reused `cite_id`s from prior assistant messages in the workspace; strip `[cite:<id>]` markers |
| Add document existing KB | Upload to the same KB; no agent redeploy or tutor session restart |
| Add document web-only | Create/attach KB, redeploy builder + tutor, mode → `hybrid`, restart tutor session + `session_restarted` notice |
| Add document failure | Non-fatal; workspace stays `ready`, document marked `failed`, notice added |
| Voice limits | STT 10 MB server limit + 60s client auto-stop; TTS 1,500 chars after Markdown strip; optional `workspace_id` for workspace speaker |
| Session reset banner | Client-side dismissal stored in `localStorage` keyed by workspace |
| Tutor stream errors | SSE `error` event; user message kept, no partial assistant message saved |
| Recap storage | Assistant message with `messages.kind="recap"` (migration `9b2f4c7a1d10`); snapshot includes latest `recap` with parsed summary + recall questions |
| Recap execution | Fresh tutor session per recap job, deleted best-effort; failures are non-fatal and add a notice |
| Production storage | Vercel Blob private store via `vercel-blob` sync SDK; `BLOB_READ_WRITE_TOKEN` required in production; local filesystem in development |
| Production upload limit | 4 MB document limit in production (Vercel Function 4.5 MB body limit); 20 MB in development; client uploads not implemented |
| Vercel deployment | Project `anveshan` (team `saurabh-20a5`), production URL https://anveshan-livid.vercel.app, API + daemon in `sin1`, Services + Daemons beta worked (no fallback) |
| Mobile layout | Map / Guide / Chat tabs below `lg`; outline list fallback for React Flow |
| Fonts | Noto Sans + script-specific Noto fonts via Google Fonts |
| Demo seed | `apps/api/scripts/seed_demo.py`, idempotent via gitignored `.demo_session.json`, `--force` recreates |
| Python tooling | `uv` in `apps/api`: `uv.lock` + `.python-version` (3.12), dev deps in `[dependency-groups] dev`, `uv sync` / `uv run` everywhere |

## Open questions / risks

- Tutor `sarvam-105b` sometimes appends an English meta sentence after Hindi/Tamil answers; prompt it to respond only in the target language.
- Later tutor turns may reuse a `[cite:<id>]` marker without re-emitting a `data-citations` event; Phase 4 resolves these from prior assistant messages in the workspace by `cite_id` (KB citation endpoints not needed).
- `turns.get().output_citations` is not populated for non-structured tutor/web/hybrid turns; collect citations from `data-citations` events and `data-output.data.citations`.
- Vercel Services and Daemons are beta; they worked on the Hobby plan for this deployment (daemon 1 instance in `sin1`). Local `vercel build` on Windows can fail with an EPERM symlink error in the Vercel CLI cache; use remote build (`vercel --prod`) or a non-Windows environment.
- Production document uploads are limited to 4 MB because Vercel Functions cap request bodies at 4.5 MB. Client-side direct-to-Blob uploads were not implemented for the MVP.
- Worker handles `bootstrap_workspace`, `expand_node`, `add_document`, and `recap`.
- Workspace page polls while workspace status is `queued`/`provisioning`/`ingesting`/`building_map` or an `active_job` exists; `ready` is the terminal success state.
- Builder tends to add children even for simple follow-up questions; the “0 children when no new sub-topic” instruction is not reliably followed (live follow-up added 4 children). Consider stronger prompt wording or a server-side heuristic in a later phase.
- Document citation dedupe by `(kind, url/title, quote)` collapses multiple page citations with no quote into one source per node; revisit if per-page source granularity is needed.
- Sarvam `knowledge_bases.files.markdown` returned `404 CHAT_NOT_FOUND` live for TXT and PDF (with/without `agent_id`); outline fetch logs a warning and continues with the KB alone. Revisit if Sarvam enables/fixes the parsed-markdown endpoint.
- Document-mode structured citations arrive as `kb-tree` with generic label `content.md`; normalization maps them to the uploaded document filename. Watch citation shapes during Phase 3 expansion.
- Voice endpoints are implemented; STT duration is enforced via a 10 MB server size limit and a 60s client auto-stop (the server does not parse audio duration). TTS truncates stripped text to 1,500 characters.
- Add-document retry after a partial failure past document-ready could add a duplicate `source_added` notice; not observed in the live run.
- `sarvamai` 0.1.52 still lacks newer speaker IDs in its type literals; runtime accepts them (upgrade to 0.1.53+ when available).

## Phase tracker

| Phase | File | Status |
|---|---|---|
| 0 | `01-phase-0-sarvam-spike.md` | Complete |
| 1 | `02-phase-1-foundation.md` | Complete |
| 2 | `03-phase-2-ingestion-initial-map.md` | Complete |
| 3 | `04-phase-3-expansion-followups.md` | Complete |
| 4 | `05-phase-4-tutor-voice.md` | Complete |
| 5 | `06-phase-5-polish-deploy.md` | Complete |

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

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
