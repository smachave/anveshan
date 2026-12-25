# Phase 1 — Foundation

## Goal

Stand up the application skeleton: React/Vite frontend, FastAPI backend, Neon Postgres schema, anonymous cookie auth, local file storage, a Postgres-backed job worker, and workspace provisioning with Sarvam agents and a knowledge base.

At the end of this phase, a user can create a workspace, upload a document, and watch it provision a Sarvam KB, builder agent, tutor agent, and tutor session. No mind map is generated yet.

## Prerequisites

- Phase 0 complete; read `phase-0-findings.md`.
- Neon project `anveshan` accessible through the `neon` CLI.
- `SARVAM_API_KEY` available.
- Node.js and Python 3.12+ available.

## Deliverables

- `apps/api` FastAPI application with models, migrations, auth, storage, jobs, and Sarvam wrapper.
- `apps/web` React/Vite application with library page and new-workspace flow.
- Initial Alembic migration applied to the Neon `dev` branch.
- A running local worker that processes `bootstrap_workspace` jobs.
- Tests for auth scoping, job claiming, and storage.

## Alembic in one paragraph

Alembic is the database migration tool for SQLAlchemy. It is like version control for the database schema. Each schema change is a Python migration file with an `upgrade()` and `downgrade()` function. `alembic upgrade head` applies all pending migrations; `alembic revision --autogenerate -m "message"` creates a new migration by comparing the SQLAlchemy models to the database. We use it so the local Neon `dev` branch and the production Neon `main` branch always have the same tables and columns without manual SQL.

## Tasks

### 1. Repo scaffold

Create:

```text
apps/
  api/
    app/
      main.py
      config.py
      db.py
      models/
      schemas/
      routers/
      services/
      worker.py
    alembic/
    tests/
    scripts/
    pyproject.toml
  web/
    src/
    package.json
    vite.config.ts
    tailwind.config.ts
docs/plan/
.gitignore
README.md
```

- Add `.gitignore` entries for `.env`, `.venv`, `node_modules`, `dist`, `data/uploads`, `__pycache__`, `.pytest_cache`.
- Add a root `README.md` with local setup commands.
- Do not commit secrets.

### 2. Neon setup

- Create a `dev` branch from `main` using the Neon CLI.
- Fetch the pooled and direct connection strings for the `dev` branch.
- Put them in `apps/api/.env` as `DATABASE_URL` (pooled) and `DATABASE_URL_DIRECT` (direct).
- Never print the connection strings in logs or commit them.

### 3. FastAPI foundation

- `config.py`: Pydantic settings for `SARVAM_API_KEY`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `SESSION_SECRET`, `APP_ENV`, `UPLOAD_DIR`, model names.
- `db.py`: SQLAlchemy 2.0 sync engine and session factory using `psycopg` (v3).
- `main.py`: FastAPI app, `SessionMiddleware`, router registration, health endpoint.
- `GET /api/health` returns `{ "status": "ok" }`.

Use sync SQLAlchemy and sync route handlers. FastAPI runs sync handlers in a threadpool, and the Sarvam Python SDK is sync. This keeps the worker and API code consistent.

### 4. Database models and Alembic

Implement the tables from `00-overview.md`:

- `users`
- `workspaces`
- `documents`
- `nodes`
- `sources`
- `messages`
- `sarvam_sessions`
- `jobs`
- `workspace_events`
- `map_events`

Add the partial unique indexes:

- one active tutor session per workspace,
- one active job per workspace.

Set up Alembic:

- `alembic init alembic` inside `apps/api`.
- Read `DATABASE_URL_DIRECT` in `alembic/env.py`.
- Generate the initial migration with autogenerate.
- Run `alembic upgrade head`.
- Verify tables and indexes in the Neon `dev` branch.

### 5. Anonymous cookie auth

- Use Starlette `SessionMiddleware` with `SESSION_SECRET`.
- Cookie name `anveshan_session`, `HttpOnly`, `SameSite=Lax`, `Secure` only in production.
- Dependency `get_current_user`:
  - read `user_id` from the session,
  - if missing, create a `users` row and store its ID,
  - return the user.
- Every workspace query filters by `user_id`.
- Return `404` for workspaces owned by another user.

### 6. Storage abstraction

Create a `Storage` protocol:

- `save(key: str, data: bytes) -> None`
- `read(key: str) -> bytes`
- `delete(key: str) -> None`

Implement `LocalStorage` using `UPLOAD_DIR`. Production Vercel Blob storage is added in Phase 5.

### 7. Job queue and worker

- `jobs` table is the queue.
- Worker loop:
  - claim one job with `SELECT ... FOR UPDATE SKIP LOCKED` where `status = 'queued'` and `run_after <= now()`,
  - set `status = 'running'`, `locked_at = now()`,
  - execute the job handler,
  - on success: `status = 'done'`, store result,
  - on failure: increment attempts; if attempts < max_attempts, set `status = 'queued'` with a short backoff; otherwise `status = 'failed'`.
- Handle `SIGTERM` by finishing the current job and stopping.
- Poll every 1 second when idle.
- Add a `python -m app.worker` entrypoint.

### 8. Sarvam wrapper

Create `services/sarvam.py` wrapping:

- `SarvamManagedAgents` for agents, sessions, turns.
- `SarvamAI` for STT/TTS.
- Knowledge base operations: create KB, upload document, get parsed markdown, delete KB.
- Agent operations: create builder/tutor, attach KB, save version, deploy, delete.
- Session operations: create tutor session, stream turn, create turn, get turn.

Use the exact method names verified in Phase 0. Keep all Sarvam calls behind this wrapper so tests can mock it.

### 9. Workspace provisioning

Implement `bootstrap_workspace` job:

1. Set workspace status `provisioning`.
2. If mode is `document` or `hybrid`:
   - create a Sarvam KB,
   - store `kb_id` on the workspace,
   - upload the document from storage,
   - wait until the file is `ready`,
   - store `sarvam_file_id` and document status `ready`.
3. Create the builder agent:
   - name `anveshan-builder-<short-id>`,
   - settings from `00-overview.md`,
   - attach KB if present,
   - save version and deploy,
   - store `builder_agent_id` and `builder_version`.
4. Create the tutor agent:
   - name `anveshan-tutor-<short-id>`,
   - settings from `00-overview.md`,
   - attach KB if present,
   - save version and deploy,
   - store `tutor_agent_id` and `tutor_version`.
5. Create the tutor session with `end_user_id = user_id`, title = workspace title, metadata = `{workspace_id, role: "tutor"}`.
6. Store the active `sarvam_sessions` row.
7. Set workspace status `provisioned` (add this status to the enum) and job status `done`.

Idempotency: if the job is retried, reuse existing `kb_id`, agent IDs, and active session instead of creating duplicates. On unrecoverable failure, set workspace status `error` and store `error_message`.

### 10. API endpoints for Phase 1

Implement:

- `POST /api/workspaces` (multipart)
  - Validate mode and file presence:
    - `document`: file required.
    - `web`: prompt required, no file.
    - `hybrid`: file required, prompt optional.
  - Validate language code is in the 11-language set.
  - Save the file to storage.
  - Create workspace and document rows.
  - Enqueue `bootstrap_workspace`.
  - Return `202 {workspace_id, job_id}`.
- `GET /api/workspaces` — list current user’s workspaces.
- `GET /api/workspaces/{id}` — snapshot with workspace, documents, active job, notices.
- `PATCH /api/workspaces/{id}` — title, language_code, tts_speaker.
- `DELETE /api/workspaces/{id}` — delete Sarvam agents, KB, sessions, DB rows.

Stub `POST /api/workspaces/{id}/expand`, `POST /api/workspaces/{id}/ask`, and `POST /api/workspaces/{id}/documents` with `501` until later phases.

### 11. Frontend foundation

- Vite + React + TypeScript + Tailwind.
- React Router routes:
  - `/` — library page.
  - `/workspaces/:id` — workspace page (placeholder for Phase 2).
- API client with `credentials: "include"` and Vite proxy `/api` → `http://localhost:8000`.
- Library page:
  - list workspaces,
  - “New workspace” modal with mode tabs: Document / Web / Both,
  - file dropzone,
  - concept input,
  - language picker (11 languages),
  - submit and navigate to workspace page.
- Workspace page:
  - show title, mode badge, language, status,
  - poll `GET /api/workspaces/{id}` every 1.5 seconds while status is not `ready`/`error`,
  - show provisioning progress messages,
  - show error state with retry guidance.

### 12. Tests

Backend:

- Auth scoping: user A cannot read/update/delete user B’s workspace.
- Job claiming: two workers do not claim the same job.
- Storage save/read/delete.
- Workspace creation validation for all three modes.
- Provisioning job with a mocked Sarvam client creates KB, agents, session, and updates status.

Frontend:

- Library page renders empty state.
- New workspace modal validates required fields.
- Workspace page shows provisioning status.

## Acceptance criteria

- `alembic upgrade head` succeeds on the Neon `dev` branch.
- A user can create a document workspace through the UI.
- The worker provisions a Sarvam KB, builder agent, tutor agent, and tutor session.
- Workspace status moves from `queued` → `provisioning` → `provisioned`.
- A web-only workspace provisions agents without a KB.
- A hybrid workspace provisions a KB and agents with web search on.
- Workspaces are isolated by the anonymous cookie.
- `GET /api/workspaces/{id}` returns the provisioned IDs and status.
- Tests pass.
- `PROGRESS.md` is updated.

## Handoff notes

- Record the exact Sarvam SDK method names used in `services/sarvam.py`.
- Record any provisioning latency issues.
- Note whether the Neon pooled connection works for FastAPI and the direct connection works for Alembic/worker.
- Phase 2 extends `bootstrap_workspace` to generate the initial map and adds React Flow.
