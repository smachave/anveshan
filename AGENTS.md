# AGENTS.md

Anveshan is a two-app repo: `apps/web` (React/Vite/TS) and `apps/api` (FastAPI + worker + Alembic). Root `vercel.json` deploys both plus a worker daemon. Read `README.md` for setup/deploy, `docs/architecture.md` for architecture, and `docs/PROGRESS.md` for current state/known issues.

## Commands (run from the app directory)
- Python tooling: use `uv` for all Python work in `apps/api`; never use `pip`, `python -m venv`, bare `python`/`pytest`, or manual venv activation. Dev dependencies are the `dev` dependency group.
- API setup: `cd apps/api && uv sync` (installs the `dev` group; uses `uv.lock` and `.python-version`; commit both, never `.venv`).
- API server: `cd apps/api && uv run uvicorn app.main:app --reload --port 8000`.
- Worker: `cd apps/api && uv run python -m app.worker` (`--once` processes one job). Jobs stay queued without it.
- Migrations: `cd apps/api && uv run alembic upgrade head`; autogenerate with `uv run alembic revision --autogenerate -m "..."`.
- API tests: `cd apps/api && uv run pytest`; single test: `uv run pytest tests/test_expansion.py -k <name>`.
- Python dependencies: use `uv add`, `uv add --dev`, `uv remove`; do not hand-edit `pyproject.toml` or `uv.lock`.
- Web: `cd apps/web && npm install && npm run dev`; Vite proxies `/api` to `http://localhost:8000`.
- Web tests: `cd apps/web && npm test`; single file: `npm test -- src/pages/WorkspacePage.test.tsx` (add `-t <name>` for one test).
- Typecheck/build: `cd apps/web && npm run build` (runs `tsc --noEmit && vite build`). No lint script or CI workflow.

## Environment and database
- Settings load `apps/api/.env` and repo-root `.env`; `.env.local` is not read by the API. Never print/commit `.env*`; `.env.example` is the template.
- API uses pooled `DATABASE_URL`; Alembic uses `DATABASE_URL_DIRECT` (fallback `DATABASE_URL`); worker requires `DATABASE_URL_DIRECT`. `db.py` normalizes URLs to `postgresql+psycopg://`.
- Backend tests need a real Postgres URL (`DATABASE_URL_DIRECT` or `DATABASE_URL`), create/drop schema `anveshan_test`, and skip if absent. They build tables from models, not migrations, and use `FakeSarvamService` in `tests/fakes.py` (extend it when adding Sarvam calls).
- Schema changes need both SQLAlchemy model updates and an Alembic migration; apply to Neon `dev` locally and `main` before production deploy.
- Storage is local filesystem unless `BLOB_READ_WRITE_TOKEN` is set; production requires Blob. Upload limit is 20 MB in development and 4 MB in production (Vercel body cap).
- `README.md` and `apps/api/Dockerfile` still contain legacy `venv`/`pip` commands; treat the `uv` rules above as authoritative and migrate them to `uv` (`uv sync --frozen` in Docker/CI) when touching those files.

## Architecture and change map
- Backend is sync SQLAlchemy 2.0 + psycopg v3; worker is a Postgres `jobs` queue (`FOR UPDATE SKIP LOCKED`). API enqueues, worker executes; one active job per workspace (DB partial unique index, API returns 409).
- Add job types in `app/worker.py:default_handlers` plus a handler service; add to `NON_FATAL_JOB_TYPES` in `app/services/jobs.py` if failure should leave the workspace `ready` with a notice. `bootstrap_workspace` is fatal; `expand_node`, `add_document`, `delete_document` are non-fatal.
- Map patches are validated server-side and applied atomically; never persist partial nodes. Dedupe, depth-5, and 80-node limits live in `services/map_builder.py` and `services/expansion.py`.
- Node TL;DR: `nodes.summary` (nullable plain text, ≤400 chars) is generated on expand from `MapPatch.target_summary` with a deterministic `_derive_summary(explanation)` fallback, exposed as `NodeRead.summary`, and backfilled for existing explored nodes with `cd apps/api && uv run python -m app.scripts.backfill_summaries`. Initial maps must have `target_summary=null`; new children start with `summary=None`.
- Auth is an anonymous signed cookie (`anveshan_session`). Scope every workspace query through `get_owned_workspace`/the current user; other users' workspaces return 404.
- Sarvam calls are wrapped in `app/services/sarvam.py`. Keep builder model `deepseekv4.1-flash-1214` (structured `MapPatch`; `sarvam-105b` was unreliable) and tutor `sarvam-105b`.
- Tutor `/ask` streams SSE `delta`/`done`/`error`. Collect citations from stream `data-citations` and `data-output.data.citations` (not `turns.get().output_citations` for non-structured turns), resolve reused `cite_id`s from prior messages, and strip `[cite:<id>]` markers. `knowledge_bases.files.markdown` currently returns 404 live; outline fetch is best-effort.
- Adding a document to an existing KB keeps the tutor session; adding the first document to a web-only workspace switches it to `hybrid` and restarts the tutor session with a seeded summary.
- Deleting a document removes its KB file and `documents` row without rebuilding the map or restarting the tutor session; `sources.document_id` becomes null while stored source titles/quotes stay. It is a non-fatal `delete_document` job and adds a `source_deleted` notice.
- Supported languages/default TTS speakers are duplicated in `apps/api/app/languages.py` and `apps/web/src/constants/languages.ts`; update both.
- Frontend API calls live in `src/api/client.ts`, shared types in `src/types/index.ts`. `WorkspacePage` polls while status is not `ready` or an active job exists.
- Workspace UI is a full-viewport shell (`h-[100dvh]`, no page scroll): `WorkspaceTopBar`, full-bleed `MindMapCanvas`, overlay `BranchPanel` (desktop ≥1024px) / `BranchSheet` (mobile bottom sheet), and overlay `WorkspacesSidebar`. `/` renders the `LibraryPage` landing page (hero, three-step getting-started guide, searchable workspace card grid); it shares `useWorkspaceLibrary`, `WorkspaceCard`, `RenameWorkspaceDialog`, and `DeleteWorkspaceDialog` with the overlay sidebar. Workspace names can be renamed from the library/sidebar pencil action or the top-bar pencil button via the existing `PATCH /workspaces/{id}` title support. `BranchDigest` shows `summary`/key points with collapsed explanation and inline superscript citations (click opens the citation popover/sheet; there is no bulk sources panel); Listen reads the digest (`buildDigestSpeech`), never the full explanation (TTS truncates at 1,500 chars and strips cite markers). The top-bar `Sources` button opens `SourcesModal` for uploading, listing, and removing documents (plus workspace notices); add/remove are disabled while any job is active.
- Selection vs focus: clicking an explored node (`explored_at` set) selects it and moves the camera into focus mode (`focusedNodeId` + `mapViewMode='focus'`); clicking an unexplored node only selects it (`selectedNodeId`) and leaves the current view unchanged. The bottom Focus/Whole map toggle centers the currently selected branch when Focus is clicked (including recentering an already-focused view), the toolbar parent chip and expanding a branch also move the camera, and the branch panel/sheet has no Focus button. Workspaces open on the whole map; `getFocusView` keeps its `selectedId` contract for layout tests. Panel open state persists in `localStorage` (`anveshan-panel-open`).

## Deployment and repo conventions
- `vercel.json` defines Services `web`/`api` and Daemon `worker` (1 instance, `sin1`); `/api/*` routes to `api`, everything else to `web`. The daemon runs in production only, not previews or `vercel dev`.
- Before `vercel --prod --yes`, migrate Neon `main` with `DATABASE_URL_DIRECT`. On Windows, local `vercel build` can fail with an EPERM symlink error; use the remote build.
- Repo convention: update `docs/PROGRESS.md` at the end of each work session (what changed, files, decisions, known issues, next step) and commit.
