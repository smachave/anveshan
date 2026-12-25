# Progress

## Current status

- **Phase:** Phase 1 — Foundation (complete)
- **Plan files written:** 2026-12-25
- **Next step:** Start Phase 2 in a fresh session. Read `00-overview.md`, `PROGRESS.md`, `03-phase-2-ingestion-initial-map.md`, and `phase-0-findings.md`.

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
| Phase 1 terminal status | `provisioned` (Phase 2 will add `ready` after initial map generation) |
| Test DB | Isolated `anveshan_test` schema on Neon `dev`, created/dropped per pytest session |

## Open questions / risks

- Tutor `sarvam-105b` sometimes appends an English meta sentence after Hindi/Tamil answers; prompt it to respond only in the target language.
- Later tutor turns may reuse a `[cite:<id>]` marker without re-emitting a `data-citations` event; collect citations across the session or resolve `cite_id` via the KB citation endpoints.
- `turns.get().output_citations` is not populated for non-structured tutor/web/hybrid turns; collect citations from `data-citations` events and `data-output.data.citations`.
- Are Vercel Daemons available on the account/plan? If not, use Vercel Queues push mode or synchronous generation.
- Vercel Services and Daemons are beta; verify exact config in Phase 5.
- Phase 1 worker only handles `bootstrap_workspace`; other job types fail as unrecoverable until later phases register handlers.
- Workspace page polling stops on `provisioned`, `ready`, or `error`; Phase 2 should keep `ready` as the terminal success state once initial map generation is added.
- Voice wrapper methods (`transcribe`, `speak`) are implemented in `services/sarvam.py`; voice HTTP endpoints arrive in Phase 4.
- `sarvamai` 0.1.52 still lacks newer speaker IDs in its type literals; runtime accepts them (upgrade to 0.1.53+ when available).

## Phase tracker

| Phase | File | Status |
|---|---|---|
| 0 | `01-phase-0-sarvam-spike.md` | Complete |
| 1 | `02-phase-1-foundation.md` | Complete |
| 2 | `03-phase-2-ingestion-initial-map.md` | Not started |
| 3 | `04-phase-3-expansion-followups.md` | Not started |
| 4 | `05-phase-4-tutor-voice.md` | Not started |
| 5 | `06-phase-5-polish-deploy.md` | Not started |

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

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
