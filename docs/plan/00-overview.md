# Anveshan — Implementation Plan Overview

> Working name: **Anveshan**. Product concept: “Read More Books” — a step-by-step mind-map tutor that helps people read more and remember what they read.

## How to use these plan files

This directory is the source of truth for the build. Each phase is written to be run in a **new session**.

At the start of a session, read:

1. `00-overview.md` (this file)
2. `PROGRESS.md`
3. The phase file you are implementing

At the end of a session:

1. Update `PROGRESS.md` with what was completed, decisions, known issues, and the next step.
2. Commit the work.
3. Stop when the phase acceptance criteria are met.

Suggested prompt for a new session:

> Read `docs/plan/00-overview.md`, `docs/plan/PROGRESS.md`, and `docs/plan/03-phase-2-ingestion-initial-map.md`. Implement Phase 2. Update `PROGRESS.md` when the acceptance criteria are met.

Do not skip Phase 0. It verifies the Sarvam behaviors the rest of the plan depends on.

## Product summary

The user creates a learning workspace in one of three modes:

- **Document** — upload a book, paper, notes, or PDF. The map is grounded in the document.
- **Web** — ask to learn a concept. The agent researches the web and builds the map.
- **Hybrid** — upload a document and allow web research for gaps.

The core loop is deliberately slow:

1. Show only the root and 4–6 top-level branches.
2. The user picks a branch or asks a follow-up question.
3. The agent explains that branch and adds 0–5 direct children.
4. The user goes deeper only where they are interested.
5. The map grows one level at a time.

The map is never generated as one huge tree.

## MVP scope

In scope:

- Create a workspace from a document, a concept, or both.
- Upload a document to a Sarvam knowledge base and attach it to workspace agents.
- Generate an initial map: root + 4–6 branches, no grandchildren.
- Expand a branch: explanation, key points, 0–5 children, sources.
- Ask a follow-up question on a branch and update that branch.
- General tutor chat with streaming responses.
- Voice input (STT) and voice playback (TTS).
- 11-language content and voice support; English UI.
- Anonymous cookie-based demo user.
- Local demo first, then Vercel deployment.

Out of scope for MVP:

- Real login / account management.
- UI localization.
- Collaborative or shared workspaces.
- Automatic map rebuild after adding a new document.
- Quizzes, spaced repetition, or flashcards (recap/quick-check is a Phase 5 stretch).
- Mobile-native apps.
- All 22 Indian languages for generation/TTS (STT supports 23, but generation/TTS are limited to the 11-language set below).

## Locked decisions

| Decision | Choice |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind + `@xyflow/react` |
| Backend | FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2 |
| Database | Neon Postgres (project `anveshan`, region `aws-ap-southeast-1`) |
| Local dev | Neon `dev` branch, local uploads, local API/worker/Vite processes |
| Production | Vercel Services (beta) for web + API, Vercel Daemon (public beta) for worker, Vercel Blob for uploads |
| Vercel region | `sin1` (Singapore), close to Neon |
| Auth | Signed anonymous cookie; no login UI |
| Languages | 11-language set for content/voice; English UI |
| Voice | Sarvam `saaras:v4` STT (accepts browser WebM/Opus directly), `bulbul:v4-flash` TTS |
| Agents | Per-workspace `builder` + `tutor` agents, both attached to the workspace KB |
| Models | Builder: `deepseekv4.1-flash-1017`; Tutor: `sarvam-105b` (Phase 0: `sarvam-105b` emitted string `"null"` for nullable `MapPatch` fields and failed expand) |
| Team | 1 developer, flexible timeline |

### Supported language set

Use these language codes for the MVP picker:

| Language | Code | Default TTS speaker |
|---|---|---|
| English | `en-IN` | `aparna_en_edtech` |
| Hindi | `hi-IN` | `ishita_hi_edtech` |
| Bengali | `bn-IN` | `roopa_bn_conversational` |
| Kannada | `kn-IN` | `chaitra_kn_narration` |
| Malayalam | `ml-IN` | `sreejith_ml_customer` |
| Tamil | `ta-IN` | `gokul_ta_narration` |
| Marathi | `mr-IN` | `mrunal_mr_narration` |
| Telugu | `te-IN` | `kavitha_te_narration` |
| Punjabi | `pa-IN` | `harpreet_pa_narration` |
| Gujarati | `gu-IN` | `pooja_gu_conversational` |
| Odia | `od-IN` | `ipsita_or_customer` |

Store `language_code` and `tts_speaker` on the workspace. Pass the target language in each turn’s prompt so changing language does not require an agent version change. UI chrome stays English.

## Architecture

```text
Browser (React + Vite + React Flow)
   │  REST + SSE
   ▼
FastAPI API (Vercel Service in production)
   ├── Neon Postgres: workspaces, documents, nodes, sources, messages, jobs, sessions
   ├── Local storage (dev) / Vercel Blob (prod): uploaded files
   ├── Sarvam Managed Agents: per-workspace builder + tutor
   ├── Sarvam Knowledge Bases: one KB per document/hybrid workspace
   └── Sarvam STT/TTS: saaras:v4 / bulbul:v4-flash

Worker (local process in dev / Vercel Daemon in prod)
   └── Polls Neon `jobs` table, calls Sarvam agents, applies map patches
```

### Why per-workspace agents

- The agent can search and cite the workspace KB natively.
- Each workspace has its own `builder` and `tutor` because `output_schema` is an agent-level setting.
- Both agents attach the same workspace KB.
- Phase 0 verified: adding a file to an already-attached KB does **not** change the agent version or reset the tutor session. The same session sees the new file once it is `ready` (~2.7s for a small TXT in the spike).
- If a version change is required (for example, a web-only workspace gets its first document), retire the old tutor session, create a new one, seed it with a compact summary, and show a notice. The map and chat transcript remain in our database.

### Sarvam integration notes (Phase 0 verified)

- **Citations:** stream `data-citations` events carry `{type, id, data: {citations: [...]}}`. KB citations have `type: "kb"` (`cite_id`, `docId`, `fileId`, `collectionId`, `label`, `anchor`, `page`); web citations have `type: "web"` (`cite_id`, `url`, `title`, `snippet`, ...). Structured KB turns may also put `kb-tree` citations in `data-output.data.citations`. `turns.get().output_citations` is not populated for non-structured tutor turns; collect citations from the stream and message parts. Tutor text includes `[cite:<id>]` markers; strip or render them in the UI.
- **Structured output:** `data-output` carries `{output, citations?, mode}`; `data-output-error` carries `{errors, rawText}`; `data-turn-limit` carries `{kind, limit, value}`. `turns.get()` exposes `structured_output`, `output_errors`, `output_skipped`, `output_note`, and `usage`.
- **STT:** `saaras:v4` accepts WAV and browser WebM/Opus directly; no browser-side WAV encoding or `ffmpeg` needed. Response includes `transcript`, `language_code`, `language_probability`, and `segments`/`timestamps`/`words` fields.
- **TTS:** `bulbul:v4-flash` returns JSON `{request_id, audios: [base64]}`; decode `audios[0]` to WAV. All 11 default speakers in the language table worked.
- **Tutor language:** `sarvam-105b` sometimes appends an English meta sentence after Hindi/Tamil answers; instruct it to respond only in the target language.
- **Cleanup:** deleting sessions, agents, and the KB succeeded in the spike, including the session created with `end_user_id`.

### Agent roster per workspace

| Agent | Purpose | Model | Web search | Output |
|---|---|---|---|---|
| `builder` | Initial map and branch expansion | `deepseekv4.1-flash-1017` | Off for document-only; on for web/hybrid | Structured `MapPatch` |
| `tutor` | General chat, recap, conversational help | `sarvam-105b` | Same as builder | Streaming text |

Agent names must be lowercase letters, digits, and hyphens, max 64 characters, starting with a letter or digit. Example: `anveshan-builder-<workspace-short-id>`.

Builder settings:

- Model: `deepseekv4.1-flash-1017` (Phase 0: `sarvam-105b` emitted string `"null"` for nullable `MapPatch` fields and failed expand with a schema validation error/limit; `deepseekv4.1-flash-1017` passed both initial and expand)
- Reasoning: `low` or `medium`
- Temperature: `0.2`
- Max output tokens: `4000`
- Limits: `max_turns=8`, `max_tool_calls_per_turn=8`, `max_tokens_per_turn=40000`
- Built-in tools: `web_search` as needed; `sandbox=false`, `code_mode=false`, `todo=false`, `schedules=false`, `clarify=false`, `subagents=false`
- `output_schema`: `MapPatch`

Tutor settings:

- Model: `sarvam-105b`
- Reasoning: `low`
- Temperature: `0.4`
- Max output tokens: `2000`
- Limits: `max_turns=6`, `max_tool_calls_per_turn=6`, `max_tokens_per_turn=30000`
- Built-in tools: same as builder
- No `output_schema`

## MapPatch contract

The builder returns one level at a time. There is no recursive `children` field, so the model cannot dump a deep tree in one response.

```ts
type SourceRef = {
  ref: string;        // document filename/title or web URL
  quote?: string;     // short supporting quote
};

type ChildBranch = {
  title: string;
  hook: string;       // one-line teaser
  suggested_questions: string[];
  source_refs: SourceRef[];
};

type MapPatch = {
  action: "initial" | "expand";
  target_node_id: string | null;
  root: { title: string; overview: string } | null;
  target_explanation: string | null;
  key_points: string[];
  children: ChildBranch[];
  suggested_questions: string[];
};
```

### Initial action

- `action = "initial"`
- `target_node_id = null`
- `root` is required
- `target_explanation = null`
- `key_points = []`
- `children` has 3–6 top-level branches
- `suggested_questions` has 0–4 items

### Expand action

- `action = "expand"`
- `target_node_id` must equal the requested node ID
- `root = null`
- `target_explanation` is required
- `key_points` has 0–5 items
- `children` has 0–5 direct children
- `suggested_questions` has 0–4 items

### Server-side validation

- Reject unknown `target_node_id`.
- Reject a patch whose action does not match the job type.
- Drop duplicate child titles under the same parent (case-insensitive, trimmed).
- Drop a child whose title equals its parent.
- Enforce max depth 5. At depth 5, children must be empty.
- Enforce max 80 nodes per workspace. Truncate extra children and log a warning.
- Resolve source refs against the turn’s citations. Store verified citations; drop or mark unverified hints.
- Never apply a partial patch if the turn failed or the schema mismatched.
- Apply the patch in one database transaction.

## Data model

All primary keys are UUIDs. Timestamps are timezone-aware UTC.

### `users`

- `id`
- `created_at`
- `last_seen_at`

### `workspaces`

- `id`
- `user_id` → `users.id`
- `title`
- `description` nullable
- `mode`: `document` | `web` | `hybrid`
- `status`: `queued` | `provisioning` | `provisioned` | `ingesting` | `building_map` | `ready` | `error`
- `language_code` default `en-IN`
- `tts_speaker` nullable
- `kb_id` nullable
- `builder_agent_id` nullable
- `tutor_agent_id` nullable
- `builder_version` nullable
- `tutor_version` nullable
- `session_epoch` default `1`
- `graph_version` default `0`
- `error_message` nullable
- `created_at`, `updated_at`

### `documents`

- `id`
- `workspace_id` → `workspaces.id`
- `filename`
- `mime_type`
- `size_bytes`
- `sha256`
- `storage_key`
- `sarvam_file_id` nullable
- `status`: `uploaded` | `uploading` | `processing` | `ready` | `failed`
- `parsed_outline` nullable
- `error_message` nullable
- `created_at`, `updated_at`

### `nodes`

- `id`
- `workspace_id` → `workspaces.id`
- `parent_id` nullable → `nodes.id`
- `title`
- `title_normalized` (lowercase, trimmed)
- `hook`
- `explanation` nullable
- `key_points` JSONB default `[]`
- `depth` (root = 0)
- `sort_order`
- `origin`: `root` | `document` | `web` | `hybrid`
- `explored_at` nullable
- `created_by_job_id` nullable
- `created_at`, `updated_at`

Unique constraint: `(workspace_id, parent_id, title_normalized)`.

### `sources`

- `id`
- `workspace_id` → `workspaces.id`
- `node_id` nullable → `nodes.id`
- `kind`: `document` | `web`
- `title`
- `url` nullable
- `document_id` nullable
- `location` nullable (page/section)
- `quote` nullable
- `verified` boolean default `false`
- `created_at`

### `messages`

- `id`
- `workspace_id` → `workspaces.id`
- `node_id` nullable
- `role`: `user` | `assistant` | `system`
- `content`
- `citations` JSONB default `[]`
- `created_at`

### `sarvam_sessions`

- `id`
- `workspace_id` → `workspaces.id`
- `role`: `tutor`
- `session_id` (Sarvam session ID)
- `agent_version` nullable
- `status`: `active` | `retired`
- `retired_reason` nullable
- `seed_summary` nullable
- `created_at`, `retired_at` nullable

Partial unique index: one `active` tutor session per workspace.

### `jobs`

- `id`
- `workspace_id` nullable → `workspaces.id`
- `type`: `bootstrap_workspace` | `add_document` | `expand_node` | `recap`
- `status`: `queued` | `running` | `done` | `failed`
- `payload` JSONB
- `result` JSONB nullable
- `error_message` nullable
- `attempts` default `0`
- `max_attempts` default `3`
- `run_after` default now
- `locked_at` nullable
- `created_at`, `updated_at`

Partial unique index: one active (`queued` or `running`) job per workspace.

### `workspace_events`

- `id`
- `workspace_id` → `workspaces.id`
- `type`: `source_added` | `session_restarted` | `agent_version_changed` | `info`
- `message`
- `created_at`

### `map_events`

- `id`
- `workspace_id` → `workspaces.id`
- `node_id` nullable
- `type`: `initial_map` | `expand_node`
- `patch` JSONB
- `created_at`

## API contract

All routes are under `/api` in the browser. In local dev, Vite proxies `/api` to FastAPI. In production, Vercel Services rewrites `/api/*` to the API service.

### Auth

- `SessionMiddleware` signed cookie.
- Cookie name: `anveshan_session`.
- `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- On first request, create a `users` row and store `user_id` in the session.
- Every workspace query is scoped to the current user.
- Pass `user_id` as Sarvam `end_user_id` when creating sessions.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/workspaces` | Create workspace (multipart: `title?`, `prompt?`, `mode`, `language_code`, `file?`); enqueue `bootstrap_workspace`; return `202 {workspace_id, job_id}` |
| `GET` | `/api/workspaces` | List current user’s workspaces |
| `GET` | `/api/workspaces/{id}` | Snapshot: workspace, documents, nodes, messages, active job, notices |
| `PATCH` | `/api/workspaces/{id}` | Update title, language_code, tts_speaker |
| `POST` | `/api/workspaces/{id}/documents` | Add a document (multipart `file`); enqueue `add_document`; return `202 {job_id, session_will_restart}` |
| `POST` | `/api/workspaces/{id}/expand` | Body `{node_id, question?}`; enqueue `expand_node`; return `202 {job_id}` |
| `POST` | `/api/workspaces/{id}/ask` | Body `{message, node_id?}`; stream tutor SSE |
| `POST` | `/api/workspaces/{id}/recap` | Optional Phase 5 recap; enqueue `recap` |
| `DELETE` | `/api/workspaces/{id}` | Delete workspace, agents, KB, sessions, DB rows |
| `POST` | `/api/voice/transcribe` | Multipart audio + optional language_code; returns transcript |
| `POST` | `/api/voice/speak` | Body `{text, language_code, speaker?}`; returns audio |

### Error conventions

- `400` validation error
- `401` missing/invalid session (should be rare; cookie is created automatically)
- `404` workspace not found or not owned by current user
- `409` active job already running for workspace
- `422` FastAPI validation error
- `502` Sarvam upstream error
- `500` unexpected error

### SSE format for tutor

Use `text/event-stream` with JSON events:

```text
event: delta
data: {"text":"..."}

event: done
data: {"message_id":"...","citations":[...]}

event: error
data: {"message":"..."}
```

## Repo structure

```text
anveshan/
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
          sarvam.py
          provisioning.py
          map_builder.py
          tutor.py
          voice.py
          storage.py
          jobs.py
        worker.py
      alembic/
        versions/
      tests/
      scripts/
        spike_sarvam.py
      Dockerfile
      pyproject.toml
    web/
      src/
        api/
        components/
        pages/
        stores/
        types/
      package.json
      vite.config.ts
      tailwind.config.ts
  docs/
    plan/
  vercel.json
  .gitignore
  README.md
```

## Environment variables

| Variable | Used by | Notes |
|---|---|---|
| `SARVAM_API_KEY` | API, worker | Server-side only |
| `DATABASE_URL` | API | Neon pooled connection string |
| `DATABASE_URL_DIRECT` | Alembic, worker | Neon direct connection string |
| `SESSION_SECRET` | API | Random 32+ byte secret |
| `APP_ENV` | API, worker | `development` or `production` |
| `UPLOAD_DIR` | API, worker | Local dev only, default `./data/uploads` |
| `BLOB_READ_WRITE_TOKEN` | API, worker | Production only, Vercel Blob |
| `SARVAM_BUILDER_MODEL` | API, worker | Default `sarvam-105b` |
| `SARVAM_TUTOR_MODEL` | API, worker | Default `sarvam-105b` |

Never commit `.env` files or print secret values.

## Tooling note: Alembic

Alembic is the database migration tool for SQLAlchemy. It is version control for the database schema. Each schema change is a Python migration file with `upgrade()` and `downgrade()` functions. `alembic upgrade head` applies pending migrations; `alembic revision --autogenerate -m "message"` creates a new migration by comparing the SQLAlchemy models to the database. This keeps the local Neon `dev` branch and the production Neon `main` branch in sync without manual SQL.

## Local development shape

- Neon `dev` branch for local database.
- FastAPI: `uvicorn app.main:app --reload --port 8000` from `apps/api`.
- Worker: `python -m app.worker` from `apps/api`.
- Web: `npm run dev` from `apps/web`, proxying `/api` to `http://localhost:8000`.
- Uploads: `./data/uploads`.
- Alembic: `alembic upgrade head` using `DATABASE_URL_DIRECT`.

## Production shape (Vercel)

- `vercel.json` at repo root.
- `services.web`: `apps/web` (Vite static build).
- `services.api`: `apps/api` (FastAPI Python service).
- `daemons.worker`: `apps/api` Dockerfile, command `python -m app.worker`, one instance in `sin1`.
- Top-level rewrites: `/api/*` → `api`, everything else → `web`.
- Vercel Blob for uploads.
- Neon `main` branch for production.
- Vercel Services and Daemons are beta features. Verify availability on the account in Phase 5. Fallback if Daemons are unavailable: Vercel Queues push mode or synchronous generation within function limits.

## Definition of Done for MVP

- A new user can create a document, web, or hybrid workspace.
- A document workspace reaches `ready` and shows a root + 4–6 branches.
- A web-only workspace reaches `ready` using web research.
- Clicking a branch expands only that branch with explanation, key points, children, and sources.
- Asking a follow-up question updates the branch and adds children when appropriate.
- No initial map contains grandchildren.
- Duplicate children and depth/budget violations are prevented server-side.
- Tutor chat streams responses.
- Voice input transcribes and voice playback works for at least English and Hindi.
- Content can be generated in the 11-language set.
- Workspaces are isolated by anonymous cookie.
- Local demo runs from a clean checkout with documented commands.
- Production deployment on Vercel works with the worker daemon and Neon.

## Phase index

1. `01-phase-0-sarvam-spike.md` — verify Sarvam behavior before app code.
2. `02-phase-1-foundation.md` — scaffold, DB, auth, storage, worker, provisioning.
3. `03-phase-2-ingestion-initial-map.md` — initial map + React Flow.
4. `04-phase-3-expansion-followups.md` — branch expansion + follow-ups.
5. `05-phase-4-tutor-voice.md` — tutor chat, add-document/session reset, voice.
6. `06-phase-5-polish-deploy.md` — recap, polish, Vercel deployment, demo seed.
