# Anveshan

A step-by-step mind-map tutor that helps people read more and remember what they read.

> Product concept: “Read More Books” — upload a document, ask to learn a concept, or both, then grow a mind map one branch at a time.

## Current status

Phase 5 (Polish, Recap, and Vercel Deployment) is complete. The app is deployed at **https://anveshan-livid.vercel.app** with the Vite frontend, FastAPI API, and worker daemon in one Vercel project, backed by Neon Postgres (`main` branch) and Vercel Blob.

See `docs/plan/00-overview.md` for the full architecture and `docs/plan/PROGRESS.md` for the current state, deployment notes, and known issues.

## Repo layout

```text
apps/
  api/          FastAPI app, SQLAlchemy models, Alembic migrations, worker, tests, seed script
  web/          React + Vite + TypeScript + Tailwind frontend
docs/plan/      Implementation plan, Phase 0 findings, progress log
vercel.json     Vercel Services (web + api) and Daemon (worker) configuration
```

## Architecture summary

- **Frontend:** React + Vite + TypeScript + Tailwind + `@xyflow/react`. The workspace page has a mind-map canvas, guide panel, streaming tutor chat, voice controls, recap card, and mobile Map / Guide / Chat tabs with an outline fallback.
- **API:** FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2. Anonymous signed cookie auth (`anveshan_session`); every workspace query is scoped to the current user.
- **Worker:** Postgres-backed `jobs` queue (`FOR UPDATE SKIP LOCKED`), handling `bootstrap_workspace`, `expand_node`, `add_document`, and `recap`. Runs locally as a process and in production as a Vercel Daemon in `sin1`.
- **Sarvam:** Per-workspace builder (`deepseekv4.1-flash-1017`, structured `MapPatch`) and tutor (`sarvam-105b`, streaming) agents attached to the workspace knowledge base; `saaras:v4` STT and `bulbul:v4-flash` TTS.
- **Storage:** Local filesystem in development; Vercel Blob (private store) in production. Uploads are staged there until the worker uploads them to the Sarvam knowledge base, then the staged file is deleted.
- **Database:** Neon Postgres. `dev` branch for local development, `main` branch for production.

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (manages Python 3.12 via `apps/api/.python-version`)
- Node.js 20+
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
SARVAM_BUILDER_MODEL=deepseekv4.1-flash-1017
SARVAM_TUTOR_MODEL=sarvam-105b
```

`apps/api/.env.example` lists the same keys plus optional production keys (`BLOB_READ_WRITE_TOKEN`, `BLOB_ACCESS`, `MAX_UPLOAD_BYTES`). The API uses `DATABASE_URL`; Alembic and the worker use `DATABASE_URL_DIRECT`.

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

## API endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/workspaces` | Create workspace (multipart: `mode`, `language_code`, `title?`, `prompt?`, `file?`) |
| `GET` | `/api/workspaces` | List current user's workspaces (includes `node_count`) |
| `GET` | `/api/workspaces/{id}` | Snapshot: workspace, documents, nodes, sources, messages, active/last job, notices, session, recap |
| `PATCH` | `/api/workspaces/{id}` | Update title, language_code, tts_speaker |
| `POST` | `/api/workspaces/{id}/retry` | Re-enqueue `bootstrap_workspace` for an `error` or legacy `provisioned` workspace |
| `DELETE` | `/api/workspaces/{id}` | Delete Sarvam resources, stored files, and DB rows |
| `POST` | `/api/workspaces/{id}/documents` | Add a document (multipart `file`); enqueue `add_document`; `202 {job_id, session_will_restart}` |
| `POST` | `/api/workspaces/{id}/expand` | Enqueue `expand_node` (`{node_id, question?}`); `202 {job_id}`, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/recap` | Enqueue `recap` for explored branches; `202 {job_id}`, `400` if nothing explored, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/ask` | Stream tutor SSE (`{message, node_id?}`); `409` if a job is active |
| `POST` | `/api/voice/transcribe` | Multipart `audio` + optional `language_code`; returns `{transcript, language_code}` |
| `POST` | `/api/voice/speak` | Body `{text, language_code, speaker?, workspace_id?}`; returns `audio/wav` |

## Production deployment (Vercel)

The project uses Vercel Services (beta) for the Vite frontend and FastAPI API, and a Vercel Daemon (public beta) for the worker. `vercel.json` at the repo root defines:

- `services.web` → `apps/web` (Vite, SPA fallback to `/index.html`)
- `services.api` → `apps/api` (`app.main:app`, FastAPI)
- `daemons.worker` → `apps/api/Dockerfile`, command `python -m app.worker`, one instance in `sin1`
- Top-level rewrites: `/api/*` → `api`, everything else → `web`

### Automated deployment (GitHub Actions)

`.github/workflows/ci-cd.yml` runs on every pull request and every push to `master`:

- `test-api` — runs `uv run pytest` against a throwaway Postgres service container (no Neon or Sarvam credentials needed).
- `test-web` — runs `npm test` and `npm run build`.
- `deploy` — only on pushes to `master`, after both test jobs pass: links the Vercel project, runs `alembic upgrade head` against Neon `main`, deploys with `vercel deploy --prod --yes` (remote build), and checks `/api/health`.

Add these repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `VERCEL_TOKEN` | Vercel account token scoped to team `saurabh-20a5` |
| `VERCEL_ORG_ID` | `team_bP2dZ5GAAFqmwfuMlX5SJ5bf` (from `.vercel/project.json`) |
| `VERCEL_PROJECT_ID` | `prj_OML289g4dwXpSBEDsp1CaO5UrF5i` (from `.vercel/project.json`) |
| `DATABASE_URL_DIRECT` | Neon `main` direct connection string |

Application secrets stay in Vercel; the workflow only needs the four secrets above. Migrations run before the deploy, so keep them additive and backward-compatible. If the Vercel project is also connected to GitHub's Git integration, disable automatic Git deployments so it does not race with the workflow.

### Manual deployment (fallback)

#### 1. Link and provision

```bash
vercel link --yes --scope <team> --project anveshan
vercel blob create-store anveshan-uploads --access private --region sin1 --yes
```

The Blob store connection adds `BLOB_READ_WRITE_TOKEN` to the project.

#### 2. Environment variables (Production)

Set these in Vercel (never commit or print secret values):

- `SARVAM_API_KEY`
- `DATABASE_URL` — Neon `main` pooled connection string
- `DATABASE_URL_DIRECT` — Neon `main` direct connection string
- `SESSION_SECRET` — random 32+ byte secret
- `APP_ENV=production`
- `BLOB_READ_WRITE_TOKEN` — from the connected Blob store
- `BLOB_ACCESS=private`
- `SARVAM_BUILDER_MODEL=deepseekv4.1-flash-1017`
- `SARVAM_TUTOR_MODEL=sarvam-105b`

Optional: `MAX_UPLOAD_BYTES` (defaults to 4 MB in production and 20 MB in development).

#### 3. Migrate the production database

Run Alembic against the Neon `main` direct connection string before deploying:

```bash
cd apps/api
DATABASE_URL_DIRECT="<neon-main-direct-url>" uv run alembic upgrade head
```

#### 4. Deploy

```bash
vercel --prod --yes
```

Verify:

```bash
vercel daemons inspect worker
vercel logs --deployment <production-url> --since 10m
curl https://<production-url>/api/health
```

#### 5. Seed the demo workspace

The seed script creates a demo user/workspace through the public API, runs the full bootstrap flow, expands the first branch, and prints the workspace URL plus cookie instructions. It is idempotent via `apps/api/scripts/.demo_session.json`; pass `--force` to delete and recreate the demo workspace.

```bash
cd apps/api
uv run python scripts/seed_demo.py --base-url https://<production-url>
```

#### 6. Wipe all data (reset)

`apps/api/scripts/wipe_data.py` removes all Anveshan data:

- **Sarvam:** sessions, agents, and knowledge bases. By default it is Anveshan-scoped: names starting with `anveshan-` plus IDs referenced by Postgres rows, and sessions belonging to those agents or carrying a workspace ID from Postgres. Pass `--all-sarvam` to delete every agent, knowledge base, and session in the Sarvam account.
- **Storage:** Vercel Blob objects under `workspaces/` when `BLOB_READ_WRITE_TOKEN` is set, otherwise everything under `UPLOAD_DIR`.
- **Postgres:** all tables in the current schema except `alembic_version` (`TRUNCATE ... RESTART IDENTITY CASCADE`). Schema and migrations are kept.
- **Local script state:** `apps/api/scripts/.demo_session.json` and `.spike_state.json`.

Stop the API and worker first. Preview with `--dry-run`, then run with `--yes` (or type `DELETE` at the prompt). If Sarvam or storage cleanup fails, Postgres is not truncated so the DB references remain for a retry.

```bash
cd apps/api
uv run python scripts/wipe_data.py --dry-run
uv run python scripts/wipe_data.py --yes
```

For production, pass the production env vars explicitly:

```bash
cd apps/api
DATABASE_URL_DIRECT="<neon-main-direct-url>" \
SARVAM_API_KEY="<key>" \
BLOB_READ_WRITE_TOKEN="<token>" \
APP_ENV=production \
uv run python scripts/wipe_data.py --yes
```

## Notes and known limitations

- Auth is an anonymous signed cookie (`anveshan_session`); every workspace query is scoped to the current user. There is no login UI.
- Supported content/voice languages: `en-IN`, `hi-IN`, `bn-IN`, `kn-IN`, `ml-IN`, `ta-IN`, `mr-IN`, `te-IN`, `pa-IN`, `gu-IN`, `od-IN`. UI chrome is English.
- Uploaded files are staged locally under `UPLOAD_DIR` in development and in a private Vercel Blob store in production. Once the worker successfully uploads a document to Sarvam and marks it `ready`, the staged file is deleted; the original remains available from Sarvam's knowledge base (`knowledge_bases.files.download_url`).
- **Production upload limit:** Vercel Functions cap request bodies at 4.5 MB, so production document uploads are limited to 4 MB (local development allows 20 MB). Client-side direct-to-Blob uploads were not implemented for the MVP.
- Initial map generation uses the workspace builder agent with the `MapPatch` schema; invalid or failed patches never create partial nodes.
- Branch expansion uses the same builder agent with `action="expand"`; patches are validated server-side (dedupe, depth 5, 80-node budget) and applied atomically. Failed expansions leave the map unchanged and the workspace `ready`, with error/retry shown in the guide panel.
- Tutor chat streams SSE (`delta`, `done`, `error`), strips `[cite:<id>]` markers from displayed text, resolves reused citations from earlier messages, and persists user/assistant messages. The tutor session is seeded with compact context on the first turn after a restart.
- Adding a document to an existing KB uploads to the same KB without restarting the tutor session. Adding the first document to a web-only workspace creates/attaches a KB, switches the workspace to `hybrid`, and restarts the tutor session with a `session_restarted` notice.
- Recap calls the tutor agent in a fresh session, stores a `kind="recap"` assistant message, and returns the latest recap in the workspace snapshot. Recap failures are non-fatal and add a workspace notice.
- Voice uses Sarvam `saaras:v4` STT (browser WebM/Opus accepted directly) and `bulbul:v4-flash` TTS (Markdown stripped, 1,500-character limit, 10 MB audio limit).
- Sarvam `knowledge_bases.files.markdown` still returns `404 CHAT_NOT_FOUND` live; outline fetch logs a warning and continues with the KB alone.
- The builder tends to add children even for simple follow-up questions; the “0 children when no new sub-topic” instruction is not reliably followed.
- Vercel Services and Daemons are beta features; the daemon runs in production only (not previews or `vercel dev`).
- Follow-up work: UI localization, all 22 languages, quizzes/spaced repetition, sharing, real auth.
