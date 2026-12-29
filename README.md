# Anveshan

A step-by-step mind-map tutor that helps people read more and remember what they read.

> Product concept: “Read More Books” — upload a document, ask to learn a concept, or both, then grow a mind map one branch at a time.

**Live:** https://anveshan-livid.vercel.app

## Repo layout

```text
apps/
  api/          FastAPI app, SQLAlchemy models, Alembic migrations, worker, tests, scripts
  web/          React + Vite + TypeScript + Tailwind frontend
docs/
  architecture.md   Architecture, data model, MapPatch contract, Sarvam notes
  deploy.md         Automated and manual deployment
  operations.md     Demo seed and data wipe scripts
  PROGRESS.md       Current state, decisions, known issues, session log
vercel.json     Vercel Services (web + api) and Daemon (worker) configuration
```

## Architecture summary

- **Frontend:** React + Vite + TypeScript + Tailwind + `@xyflow/react`. The workspace is a full-viewport shell: `WorkspaceTopBar`, full-bleed `MindMapCanvas` with focus and whole-map views, overlay `BranchPanel` (desktop) / `BranchSheet` (mobile), `WorkspacesSidebar`, and a digest-first branch panel with streaming tutor chat, voice controls, and recap.
- **API:** FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2. Anonymous signed cookie auth (`anveshan_session`); every workspace query is scoped to the current user.
- **Worker:** Postgres-backed `jobs` queue (`FOR UPDATE SKIP LOCKED`), handling `bootstrap_workspace`, `expand_node`, `add_document`, and `recap`. Runs locally as a process and in production as a Vercel Daemon in `sin1`.
- **Sarvam:** Per-workspace builder (`deepseekv4.1-flash-1214`, structured `MapPatch`) and tutor (`sarvam-105b`, streaming) agents attached to the workspace knowledge base; `saaras:v4` STT and `bulbul:v4-flash` TTS.
- **Storage:** Local filesystem in development; private Vercel Blob in production. Uploads are staged there until the worker uploads them to the Sarvam knowledge base, then the staged file is deleted.
- **Database:** Neon Postgres. `dev` branch for local development, `main` branch for production.

See `docs/architecture.md` for the data model, `MapPatch` contract, and Sarvam integration notes.

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (manages Python 3.12 via `apps/api/.python-version`)
- Node.js 22+
- Neon project `anveshan` with `dev` and `main` branches
- `SARVAM_API_KEY`
- Vercel CLI (for deployment) and a linked Vercel project with a Blob store

## Local setup

### 1. Environment

Create `apps/api/.env` (never commit it):

```bash
SARVAM_API_KEY=...
DATABASE_URL=postgresql://...        # Neon dev pooled connection string
DATABASE_URL_DIRECT=postgresql://... # Neon dev direct connection string
SESSION_SECRET=...                   # random 32+ byte secret
APP_ENV=development
UPLOAD_DIR=./data/uploads
SARVAM_BUILDER_MODEL=deepseekv4.1-flash-1214
SARVAM_TUTOR_MODEL=sarvam-105b
```

`apps/api/.env.example` is the full template, including optional keys (`BLOB_READ_WRITE_TOKEN`, `BLOB_ACCESS`, `MAX_UPLOAD_BYTES`). The API uses `DATABASE_URL`; Alembic and the worker use `DATABASE_URL_DIRECT`.

### 2. API dependencies and migrations

```bash
cd apps/api
uv sync
uv run alembic upgrade head
```

`uv sync` creates `.venv` from `uv.lock` and installs the `dev` dependency group. Use `uv add` / `uv add --dev` to change dependencies.

### 3. Run the API and worker

From `apps/api`:

```bash
uv run uvicorn app.main:app --reload --port 8000
```

In a second terminal, from `apps/api`:

```bash
uv run python -m app.worker
```

The worker polls the `jobs` table every second. Use `--once` to process at most one job and exit.

### 4. Run the web app

From `apps/web`:

```bash
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` to `http://localhost:8000`.

## Tests

Backend (uses an isolated `anveshan_test` schema on the Neon dev branch and drops it afterwards):

```bash
cd apps/api
uv run pytest
```

Frontend:

```bash
cd apps/web
npm test
npm run build
```

CI runs the same suites on every pull request and push to `master`: API tests against a throwaway Postgres 17 service container, and web tests plus the production build on Node 22.

## API endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/workspaces` | Create workspace (multipart: `mode`, `language_code`, `title?`, `prompt?`, `file?`) |
| `GET` | `/api/workspaces` | List current user's workspaces (includes `node_count`) |
| `GET` | `/api/workspaces/{id}` | Snapshot: workspace, documents, nodes, sources, messages, active/last job, notices, session, recap |
| `PATCH` | `/api/workspaces/{id}` | Update title, language_code, tts_speaker |
| `POST` | `/api/workspaces/{id}/retry` | Re-enqueue `bootstrap_workspace` for an `error` or legacy `provisioned` workspace |
| `DELETE` | `/api/workspaces/{id}` | Delete Sarvam resources, stored files, and DB rows; `409` if a job is active |
| `POST` | `/api/workspaces/{id}/documents` | Add a document (multipart `file`); enqueue `add_document`; `202 {job_id, session_will_restart}` |
| `DELETE` | `/api/workspaces/{id}/documents/{document_id}` | Remove a document from the KB; enqueue `delete_document`; `202 {job_id}`, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/expand` | Enqueue `expand_node` (`{node_id, question?}`); `202 {job_id}`, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/recap` | Enqueue `recap` for explored branches; `202 {job_id}`, `400` if nothing explored, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/ask` | Stream tutor SSE (`{message, node_id?}`); `409` if a job is active |
| `GET` | `/api/workspaces/{id}/messages/{message_id}/citations/{cite_id}` | Resolve one citation excerpt on demand (web snippet or document chunk via Sarvam) |
| `POST` | `/api/voice/transcribe` | Multipart `audio` + optional `language_code`; returns `{transcript, language_code}` |
| `POST` | `/api/voice/speak` | Body `{text, language_code, speaker?, workspace_id?}`; returns `audio/wav` |

## Deployment

Production deploys run automatically from `master` via `.github/workflows/ci-cd.yml`: tests gate the deploy, Alembic migrates Neon `main`, then `vercel deploy --prod --yes` runs and `/api/health` is checked. See `docs/deploy.md` for the workflow details, required GitHub secrets, and the manual deployment fallback.

## Operations

- **Seed the demo workspace:** `apps/api/scripts/seed_demo.py` — see `docs/operations.md`.
- **Wipe all data:** `apps/api/scripts/wipe_data.py` — see `docs/operations.md`.

## Known limitations

- Auth is an anonymous signed cookie (`anveshan_session`); every workspace query is scoped to the current user. There is no login UI.
- Supported content/voice languages: `en-IN`, `hi-IN`, `bn-IN`, `kn-IN`, `ml-IN`, `ta-IN`, `mr-IN`, `te-IN`, `pa-IN`, `gu-IN`, `od-IN`. UI chrome is English.
- **Production upload limit:** Vercel Functions cap request bodies at 4.5 MB, so production document uploads are limited to 4 MB (local development allows 20 MB). Client-side direct-to-Blob uploads are not implemented.
- Uploaded files are staged locally under `UPLOAD_DIR` in development and in a private Vercel Blob store in production. Once the worker uploads a document to Sarvam and marks it `ready`, the staged file is deleted; the original remains available from Sarvam's knowledge base.
- Sarvam `knowledge_bases.files.markdown` returns `404 CHAT_NOT_FOUND` live; outline fetch logs a warning and continues with the KB alone.
- The builder tends to add children even for simple follow-up questions; the “0 children when no new sub-topic” instruction is not reliably followed.
- Vercel Services and Daemons are beta features; the daemon runs in production only (not previews or `vercel dev`).
- Follow-up work: UI localization, all 22 languages, quizzes/spaced repetition, sharing, real auth.
