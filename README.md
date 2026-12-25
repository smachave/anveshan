# Anveshan

A step-by-step mind-map tutor that helps people read more and remember what they read.

> Product concept: “Read More Books” — upload a document, ask to learn a concept, or both, then grow a mind map one branch at a time.

## Current status

Phase 4 (Tutor Chat, Session Reset, and Voice) is complete: users can chat with a streaming tutor (with optional selected-node context and citations), add documents to a workspace (with a session reset notice when a web-only workspace becomes hybrid), and use push-to-talk STT and speaker playback via Sarvam. Chat history and the map persist across tutor session restarts, and the tutor session is seeded with compact context on the first turn after a restart.

See `docs/plan/00-overview.md` for the full architecture and `docs/plan/PROGRESS.md` for the current state.

## Repo layout

```text
apps/
  api/          FastAPI app, SQLAlchemy models, Alembic migrations, worker, tests
  web/          React + Vite + TypeScript + Tailwind frontend
docs/plan/      Implementation plan, Phase 0 findings, progress log
```

## Prerequisites

- Python 3.12+
- Node.js 20+
- Neon project `anveshan` with a `dev` branch
- `SARVAM_API_KEY`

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

`apps/api/.env.example` lists the same keys. The API uses `DATABASE_URL`; Alembic and the worker use `DATABASE_URL_DIRECT`.

### 2. API dependencies and migrations

```bash
cd apps/api
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[dev]"   # Windows
# source .venv/bin/activate && pip install -e ".[dev]"  # macOS/Linux

.venv/Scripts/alembic upgrade head
```

### 3. Run the API and worker

From `apps/api`:

```bash
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
```

In a second terminal, from `apps/api`:

```bash
.venv/Scripts/python -m app.worker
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
.venv/Scripts/python -m pytest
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
| `GET` | `/api/workspaces/{id}` | Snapshot: workspace, documents, nodes, sources, messages, active job, notices, session |
| `PATCH` | `/api/workspaces/{id}` | Update title, language_code, tts_speaker |
| `POST` | `/api/workspaces/{id}/retry` | Re-enqueue `bootstrap_workspace` for an `error` or legacy `provisioned` workspace |
| `DELETE` | `/api/workspaces/{id}` | Delete Sarvam resources, stored files, and DB rows |
| `POST` | `/api/workspaces/{id}/documents` | Add a document (multipart `file`); enqueue `add_document`; `202 {job_id, session_will_restart}` |
| `POST` | `/api/workspaces/{id}/expand` | Enqueue `expand_node` (`{node_id, question?}`); `202 {job_id}`, `409` if a job is active |
| `POST` | `/api/workspaces/{id}/ask` | Stream tutor SSE (`{message, node_id?}`); `409` if a job is active |
| `POST` | `/api/voice/transcribe` | Multipart `audio` + optional `language_code`; returns `{transcript, language_code}` |
| `POST` | `/api/voice/speak` | Body `{text, language_code, speaker?, workspace_id?}`; returns `audio/wav` |

## Notes

- Auth is an anonymous signed cookie (`anveshan_session`); every workspace query is scoped to the current user.
- Supported content/voice languages: `en-IN`, `hi-IN`, `bn-IN`, `kn-IN`, `ml-IN`, `ta-IN`, `mr-IN`, `te-IN`, `pa-IN`, `gu-IN`, `od-IN`.
- Uploaded files are stored locally under `UPLOAD_DIR` in development. Vercel Blob support is added in Phase 5.
- Initial map generation uses the workspace builder agent with the `MapPatch` schema; invalid or failed patches never create partial nodes.
- Branch expansion uses the same builder agent with `action="expand"`; patches are validated server-side (dedupe, depth 5, 80-node budget) and applied atomically. Failed expansions leave the map unchanged and the workspace `ready`, with error/retry shown in the guide panel.
- Tutor chat streams SSE (`delta`, `done`, `error`), strips `[cite:<id>]` markers from displayed text, resolves reused citations from earlier messages, and persists user/assistant messages. The tutor session is seeded with compact context on the first turn after a restart.
- Adding a document to an existing KB uploads to the same KB without restarting the tutor session (Phase 0 confirmed no agent version change). Adding the first document to a web-only workspace creates/attaches a KB, switches the workspace to `hybrid`, and restarts the tutor session with a `session_restarted` notice.
- Voice uses Sarvam `saaras:v4` STT (browser WebM/Opus accepted directly) and `bulbul:v4-flash` TTS (Markdown stripped, 1,500-character limit, 10 MB audio limit).
- The workspace page polls while a workspace is `queued`, `provisioning`, `ingesting`, or `building_map`, or while any job (expansion or add-document) is active; `ready` is the terminal success state.
