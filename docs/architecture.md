# Architecture

Anveshan is a step-by-step mind-map tutor that helps people read more and remember what they read. A learner creates a workspace from a document, a concept, or both, then grows a mind map one branch at a time.

The core loop is deliberately slow:

1. Show only the root and 3–6 top-level branches.
2. The user picks a branch or asks a follow-up question.
3. The agent explains that branch and adds 0–5 direct children.
4. The user goes deeper only where they are interested.
5. The map grows one level at a time.

The map is never generated as one huge tree.

## System overview

```text
Browser (React + Vite + React Flow)
   │  REST + SSE
   ▼
FastAPI API (Vercel Service in production)
   ├── Neon Postgres: workspaces, documents, nodes, sources, messages, jobs, sessions
   ├── Local storage (dev) / Vercel Blob (prod): temporary upload staging
   ├── Sarvam Managed Agents: per-workspace builder + tutor
   ├── Sarvam Knowledge Bases: one KB per document/hybrid workspace
   └── Sarvam STT/TTS: saaras:v4 / bulbul:v4-flash

Worker (local process in dev / Vercel Daemon in prod)
   └── Polls Neon `jobs` table, calls Sarvam agents, applies map patches
```

## Locked decisions

| Decision | Value |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind + `@xyflow/react` (dagre for the whole-map overview) |
| Backend | FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2 |
| Database | Neon Postgres, project `anveshan`, region `aws-ap-southeast-1` |
| Local DB | Neon `dev` branch |
| Production DB | Neon `main` branch |
| Production hosting | Vercel Services (web + api) + Vercel Daemon (worker) + Vercel Blob, region `sin1` |
| Auth | Signed anonymous cookie (`anveshan_session`); no login UI |
| Languages | 11-language set for content/voice; English UI |
| STT | `saaras:v4` (accepts browser WebM/Opus directly) |
| TTS | `bulbul:v4-flash` |
| Builder model | `deepseekv4.1-flash-1214` (structured `MapPatch`) |
| Tutor model | `sarvam-105b` (streaming) |
| DB driver | Sync SQLAlchemy 2.0 + `psycopg` v3; API uses pooled `DATABASE_URL`, Alembic/worker use `DATABASE_URL_DIRECT` |
| Worker | Postgres `jobs` table, `FOR UPDATE SKIP LOCKED`, 1s poll, retry backoff, SIGTERM graceful stop |
| Python tooling | `uv` in `apps/api`; Python 3.12 pinned via `.python-version`; dev deps in `[dependency-groups] dev` |
| Storage | Local filesystem in development; private Vercel Blob in production; staged until uploaded to Sarvam, then deleted |
| Upload limit | 20 MB in development, 4 MB in production (Vercel Function 4.5 MB body cap) |
| Test DB | Isolated `anveshan_test` schema on Neon `dev` locally; throwaway Postgres 17 container in CI |

## Supported languages and default TTS speakers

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

Store `language_code` and `tts_speaker` on the workspace. Pass the target language in each turn's prompt so changing language does not require an agent version change. UI chrome stays English.

The list is duplicated in `apps/api/app/languages.py` and `apps/web/src/constants/languages.ts`; update both.

## Agents

Each workspace has its own `builder` and `tutor` agent because `output_schema` is an agent-level setting. Both attach the same workspace knowledge base. Agent names must be lowercase letters, digits, and hyphens, max 64 characters, starting with a letter or digit (for example `anveshan-builder-<workspace-short-id>`).

| Agent | Purpose | Model | Web search | Output |
|---|---|---|---|---|
| `builder` | Initial map and branch expansion | `deepseekv4.1-flash-1214` | Off for document-only; on for web/hybrid | Structured `MapPatch` |
| `tutor` | General chat, recap, conversational help | `sarvam-105b` | Same as builder | Streaming text |

Builder settings:

- Model: `deepseekv4.1-flash-1214`
- Reasoning: `low`
- Temperature: `0.2`
- Max output tokens: `4000`
- Limits: `max_turns=8`, `max_tool_calls_per_turn=8`, `max_tokens_per_turn=40000`
- Built-in tools: `web_search` as needed; all other built-ins off
- `output_schema`: `MapPatch`

Tutor settings:

- Model: `sarvam-105b`
- Reasoning: `low`
- Temperature: `0.4`
- Max output tokens: `2000`
- Limits: `max_turns=6`, `max_tool_calls_per_turn=6`, `max_tokens_per_turn=30000`
- Built-in tools: same as builder
- No `output_schema`

Builder sessions are created fresh per attempt and deleted best-effort after the turn; they are not stored in `sarvam_sessions`. Tutor sessions are persisted: one active tutor session per workspace (partial unique index). A recap runs the tutor agent in a fresh session and deletes it best-effort.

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
  target_summary: string | null;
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
- `target_summary = null` (non-empty values are rejected)
- `key_points = []`
- `children` has 3–6 top-level branches
- `suggested_questions` has 0–4 items

### Expand action

- `action = "expand"`
- `target_node_id` must equal the requested node ID
- `root = null`
- `target_explanation` is required
- `target_summary` is optional (max 1,200 chars); normalized/derived into a plain-text TL;DR of at most 400 chars stored in `nodes.summary`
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
- Resolve source refs against the turn's citations. Store verified citations; drop or mark unverified hints.
- Never apply a partial patch if the turn failed or the schema mismatched.
- Apply the patch in one database transaction.

New children start with `summary = null`; the target node gets the generated summary when it is expanded.

## Data model

All primary keys are UUIDs. Timestamps are timezone-aware UTC. The SQLAlchemy models in `apps/api/app/models/` are the source of truth; schema changes need both model updates and an Alembic migration.

### `users`

- `id`, `created_at`, `last_seen_at`

### `workspaces`

- `id`, `user_id` → `users.id`
- `title`, `description` nullable
- `mode`: `document` | `web` | `hybrid`
- `status`: `queued` | `provisioning` | `provisioned` | `ingesting` | `building_map` | `ready` | `error`
- `language_code` default `en-IN`, `tts_speaker` nullable
- `kb_id`, `builder_agent_id`, `tutor_agent_id`, `builder_version`, `tutor_version` nullable
- `session_epoch` default `1`, `graph_version` default `0`
- `error_message` nullable
- `created_at`, `updated_at`

### `documents`

- `id`, `workspace_id` → `workspaces.id`
- `filename`, `mime_type`, `size_bytes`, `sha256`, `storage_key`
- `sarvam_file_id` nullable
- `status`: `uploaded` | `uploading` | `processing` | `ready` | `failed`
- `parsed_outline` JSONB nullable (`{text, char_count, truncated}`)
- `error_message` nullable
- `created_at`, `updated_at`

### `nodes`

- `id`, `workspace_id` → `workspaces.id`, `parent_id` nullable → `nodes.id`
- `title`, `title_normalized` (lowercase, trimmed), `hook`
- `summary` nullable (plain-text TL;DR, ≤400 chars)
- `explanation` nullable
- `key_points` JSONB default `[]`
- `suggested_questions` JSONB default `[]`
- `depth` (root = 0), `sort_order`
- `origin`: `root` | `document` | `web` | `hybrid`
- `explored_at` nullable, `created_by_job_id` nullable
- `created_at`, `updated_at`

Unique constraint: `(workspace_id, parent_id, title_normalized)`.

### `sources`

- `id`, `workspace_id` → `workspaces.id`, `node_id` nullable → `nodes.id`
- `kind`: `document` | `web`
- `title`, `url` nullable, `document_id` nullable
- `location` nullable (page/section), `quote` nullable
- `verified` boolean default `false`
- `created_at`

### `messages`

- `id`, `workspace_id` → `workspaces.id`, `node_id` nullable
- `role`: `user` | `assistant` | `system`
- `kind` nullable (`"recap"` for recap messages)
- `content`, `citations` JSONB default `[]`
- `created_at`

### `sarvam_sessions`

- `id`, `workspace_id` → `workspaces.id`
- `role`: `tutor`
- `session_id` (Sarvam session ID), `agent_version` nullable
- `status`: `active` | `retired`, `retired_reason` nullable
- `seed_summary` nullable
- `created_at`, `retired_at` nullable

Partial unique index: one `active` tutor session per workspace.

### `jobs`

- `id`, `workspace_id` nullable → `workspaces.id`
- `type`: `bootstrap_workspace` | `add_document` | `delete_document` | `expand_node` | `recap`
- `status`: `queued` | `running` | `done` | `failed`
- `payload` JSONB, `result` JSONB nullable
- `error_message` nullable
- `attempts` default `0`, `max_attempts` default `3`
- `run_after` default now, `locked_at` nullable
- `created_at`, `updated_at`

Partial unique index: one active (`queued` or `running`) job per workspace.

### `workspace_events`

- `id`, `workspace_id` → `workspaces.id`
- `type`: `source_added` | `source_deleted` | `session_restarted` | `agent_version_changed` | `info`
- `message`, `created_at`

### `map_events`

- `id`, `workspace_id` → `workspaces.id`, `node_id` nullable
- `type`: `initial_map` | `expand_node`
- `patch` JSONB, `created_at`

## Sarvam integration notes

### Knowledge base file-add behavior

Adding a file to an already-attached KB does not change either agent's live version or reset the tutor session. The same session sees the new file once it is `ready` (~2.7s for a small TXT in the live spike). Adding a document to an existing KB therefore uploads to the same KB without restarting the tutor session. Adding the first document to a web-only workspace creates/attaches a KB, redeploys the agents, switches the workspace to `hybrid`, and restarts the tutor session with a seeded summary and a `session_restarted` notice.

Removing a document enqueues a non-fatal `delete_document` job. The worker deletes the Sarvam KB file (treating an already-missing file as success), removes the `documents` row, cleans up any staged file, and adds a `source_deleted` notice. Existing map nodes, messages, and `sources` rows are kept; `sources.document_id` is set to null by the FK while stored titles and quotes remain. The workspace mode, KB, agents, and tutor session are unchanged. If KB deletion fails, the document row remains and a failure notice is added; the workspace stays `ready`.

### Citations

- Stream `data-citations` events carry `{type: "data-citations", id: "citations-<cite_id>", data: {citations: [...]}}`.
- KB citations: `{cite_id, type: "kb", docId, fileId, collectionId, label, anchor, page}`.
- Structured KB turns may put `kb-tree` citations in `data-output.data.citations`: `{cite_id, type: "kb-tree", collectionId, path, anchor, page, label}`.
- Web citations: `{cite_id, type: "web", url, title, snippet, publishedDate?, image?, favicon?}`.
- `turns.get().output_citations` is not populated for non-structured tutor/web/hybrid turns; collect citations from `data-citations` events and `data-output.data.citations` (and message parts).
- Tutor text includes `[cite:<id>]` markers; markers are preserved in stored assistant content and rendered as inline superscripts. Only referenced, resolved citations are returned (in first-appearance order, deduped by `cite_id`); there is no fallback to all turn citations, and unknown markers are removed from stored content. Later tutor turns may reuse a `cite_id` without re-emitting `data-citations`; resolve reused IDs from prior assistant messages in the workspace.
- Document-mode structured citations arrive as `kb-tree` with generic label `content.md`; normalization maps them to the uploaded document filename.
- Normalized citations keep `file_id`, `doc_id`, `collection_id`, `anchor`, `page`, and `path` for on-demand excerpt resolution. `GET /api/workspaces/{id}/messages/{message_id}/citations/{cite_id}` returns web snippets directly; for document citations it tries `citations.get(docId)` → KB search (matched by file/page/anchor) → `citations.resolve(collection_id, path, anchor)` → parsed URL fetch → matched search hit content, and returns a structured unavailable response when nothing matches. `knowledge_bases.files.markdown` is not used.

### Structured output

- `data-output` carries `{output, citations?, mode}`; skipped variant `{output: null, skipped: "limit"}`.
- `data-output-error` carries `{errors, rawText, note?}`.
- `data-turn-limit` carries `{kind, limit, value}`.
- `turns.get()` exposes `structured_output`, `output_citations`, `output_errors`, `output_note`, `output_skipped`, `usage`, `output`, `status`.

### Model reliability

- `sarvam-105b` returned string `"null"` for nullable `MapPatch` fields and failed the expand turn with a schema validation retry loop that hit `max_tokens_per_turn`. `deepseekv4.1-flash-1017` passed both initial and expand with real JSON `null` values; the builder now uses `deepseekv4.1-flash-1214` (live initial + expand smoke test passed).
- The tutor (`sarvam-105b`) sometimes appends an English meta sentence after Hindi/Tamil answers; the prompt instructs it to respond only in the target language.
- The builder tends to add children even for simple follow-up questions; the “0 children when no new sub-topic” instruction is not reliably followed.

### STT and TTS

- **STT:** `saaras:v4` accepts WAV and browser WebM/Opus directly; no browser-side WAV encoding or `ffmpeg` needed. Response includes `transcript`, `language_code`, `language_probability`, `segments`, `timestamps`, `words`. Server limit is 10 MB; the client auto-stops at 60s.
- **TTS:** `bulbul:v4-flash` returns JSON `{request_id, audios: [base64]}`; decode `audios[0]` to WAV. All 11 default speakers were verified live. Markdown is stripped and text is truncated to 1,500 characters before synthesis.
- `sarvamai` 0.1.52 runtime accepts the newer speaker IDs even though its type literals do not list them; upgrade to 0.1.53+ when available.

### Known quirks

- `knowledge_bases.files.markdown` returns `404 CHAT_NOT_FOUND` live for TXT and PDF files (with or without `agent_id`); outline fetch logs a warning and continues with the KB alone.
- Deleting sessions (including sessions created with `end_user_id`), agents, and knowledge bases works.

## API conventions

All routes are under `/api` in the browser. In local dev, Vite proxies `/api` to FastAPI. In production, Vercel Services rewrites `/api/*` to the API service. The endpoint table lives in `README.md`.

### Auth

- `SessionMiddleware` signed cookie named `anveshan_session`; `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- On first request, create a `users` row and store `user_id` in the session.
- Every workspace query is scoped to the current user; other users' workspaces return `404`.
- Pass `user_id` as Sarvam `end_user_id` when creating sessions.

### Error conventions

- `400` validation error
- `401` missing/invalid session (rare; cookie is created automatically)
- `404` workspace/node not found or not owned by the current user
- `409` active job already running for the workspace (also returned by `DELETE` while a job is active)
- `422` FastAPI validation error
- `502` Sarvam upstream error
- `500` unexpected error

### SSE format for tutor

`POST /api/workspaces/{id}/ask` streams `text/event-stream` with JSON events:

```text
event: delta
data: {"text":"..."}

event: done
data: {"message_id":"...","citations":[...]}

event: error
data: {"message":"..."}
```

On stream error, the user message is kept and no partial assistant message is saved.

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
| `BLOB_ACCESS` | API, worker | `public` or `private` (default `private`) |
| `MAX_UPLOAD_BYTES` | API | `0` uses the default (4 MB production / 20 MB development) |
| `SARVAM_BUILDER_MODEL` | API, worker | Default `deepseekv4.1-flash-1214` |
| `SARVAM_TUTOR_MODEL` | API, worker | Default `sarvam-105b` |

Never commit `.env` files or print secret values. `apps/api/.env.example` is the template.

## Production shape

`vercel.json` at the repo root defines Vercel Services for the Vite frontend and FastAPI API, a Vercel Daemon for the worker, and top-level rewrites (`/api/*` → `api`, everything else → `web`). See `docs/deploy.md` for deployment details.
