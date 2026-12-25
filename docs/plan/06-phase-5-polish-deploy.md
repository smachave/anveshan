# Phase 5 — Polish, Recap, and Vercel Deployment

## Goal

Finish the demo experience and deploy the app to Vercel with the FastAPI API, Vite frontend, worker daemon, Neon production database, and Blob storage.

At the end of this phase, the app is usable from a public URL and has a seeded demo workspace.

## Prerequisites

- Phase 4 complete.
- Vercel CLI authenticated and project linked.
- Neon `main` branch available.
- Vercel Blob store available (or a decision to use a size-limited upload path instead).
- Vercel Services and Daemons availability confirmed on the account.

## Deliverables

- Recap feature.
- Polished loading, error, empty, and mobile states.
- `vercel.json` with Services and Daemon configuration.
- Production environment variables.
- Production database migrated.
- Deployed app with a smoke-tested happy path.
- Seeded demo workspace.
- Updated README with local and production instructions.

## Tasks

### 1. Recap feature

Add a “Recap” button in the workspace header.

`POST /api/workspaces/{id}/recap`:

- Reject if an active job exists.
- Enqueue a `recap` job.
- Gather explored nodes: titles, hooks, key points, and explanations.
- Call the tutor agent (or `sarvam-105b` via Token Factory) with a prompt to produce:
  - a short summary of what the user has explored,
  - 3 recall questions.
- Store the recap as an assistant message with a `recap` marker.
- Return the recap in the workspace snapshot.

UI:

- Show recap in the guide panel or a drawer.
- Add a speaker button to read the recap aloud.
- Optional: show the 3 recall questions as collapsible items.

### 2. Polish

- Loading states:
  - document upload/ingestion,
  - initial map generation,
  - branch expansion,
  - tutor streaming,
  - voice transcription/synthesis.
- Error states:
  - Sarvam errors with retry,
  - schema mismatch with retry,
  - upload failure,
  - microphone permission denied,
  - network errors.
- Empty states:
  - no workspaces,
  - no messages,
  - no sources.
- Mobile:
  - tabs for Map / Guide / Chat,
  - an “Outline” list view as a fallback for React Flow on small screens.
- Fonts:
  - load Noto Sans and script-specific Noto fonts for the 11 languages,
  - ensure node text wraps and does not overflow.
- Accessibility:
  - keyboard focus states,
  - button labels,
  - sufficient contrast.
- Performance:
  - `onlyRenderVisibleElements` on React Flow for larger maps,
  - avoid refetching the whole workspace on every chat delta,
  - keep polling only while a job is active.

### 3. Vercel configuration

Create `vercel.json` at the repo root. Verify exact syntax against Vercel docs during this phase.

Shape:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "services": {
    "web": {
      "root": "apps/web",
      "rewrites": [
        { "source": "/(.*)", "destination": "/index.html" }
      ]
    },
    "api": {
      "root": "apps/api",
      "entrypoint": "app.main:app",
      "rewrites": [
        { "source": "/api/:path(.*)?", "destination": "/:path" }
      ]
    }
  },
  "rewrites": [
    { "source": "/api/(.*)", "destination": { "service": "api" } },
    { "source": "/(.*)", "destination": { "service": "web" } }
  ],
  "daemons": {
    "worker": {
      "root": "apps/api",
      "entrypoint": "Dockerfile",
      "command": ["python", "-m", "app.worker"],
      "instances": { "sin1": 1 }
    }
  }
}
```

Notes:

- Vercel Services is in beta on all plans.
- Vercel Daemons is in public beta. Daemons run in production only, not previews, and do not run under `vercel dev`.
- The API service receives the original `/api/...` path; the service-scoped rewrite strips `/api` so FastAPI routes stay `/workspaces`, `/voice`, etc.
- Pin the daemon to `sin1` to stay close to Neon.
- If Daemons are unavailable on the account, fall back to Vercel Queues push mode or synchronous generation within function limits. Record the decision in `PROGRESS.md`.

### 4. Worker Dockerfile

Create `apps/api/Dockerfile`:

- Base image: Python 3.12 or 3.14 slim.
- Install dependencies from `pyproject.toml`.
- Copy the app.
- Default command: `python -m app.worker`.
- Ensure the worker handles `SIGTERM` and finishes the current job.
- Test locally with `docker build` and `docker run --env-file .env`.

### 5. Vercel Blob storage

Add `VercelBlobStorage` implementing the `Storage` protocol.

- Use `BLOB_READ_WRITE_TOKEN`.
- Store uploads under a key like `workspaces/{workspace_id}/{document_id}/{filename}`.
- For files larger than the Vercel Function request body limit, use Vercel Blob client uploads:
  - API creates an upload token,
  - browser uploads directly to Blob,
  - API receives the blob key and creates the document row.
- For MVP, if client uploads are too much work, enforce a file size limit under the function body limit and document it.

### 6. Neon production branch

- Create or use the `main` branch for production.
- Run Alembic migrations against the production direct connection string before deploying.
- Use the pooled connection string for the API service.
- Use the direct connection string for the worker daemon.
- Verify the production database has all tables and indexes.

### 7. Environment variables

Set in Vercel for Production (and Preview if needed):

- `SARVAM_API_KEY`
- `DATABASE_URL` (pooled, production branch)
- `DATABASE_URL_DIRECT` (direct, production branch)
- `SESSION_SECRET`
- `APP_ENV=production`
- `BLOB_READ_WRITE_TOKEN`
- `SARVAM_BUILDER_MODEL`
- `SARVAM_TUTOR_MODEL`

Use `vercel env` or the Vercel MCP. Never print secret values.

### 8. Deploy

1. `vercel link` if not already linked.
2. `vercel env pull` for local verification.
3. Run `vercel build` locally if useful.
4. Deploy to production with `vercel --prod`.
5. Check deployment status and build logs.
6. Verify the worker daemon is running in `sin1` and processing jobs.
7. Check logs for both API and daemon.

### 9. Production smoke test

Run the full happy path on the deployed URL:

1. Open the app in a fresh browser profile.
2. Create a document workspace with a sample PDF.
3. Wait for the initial map.
4. Expand a branch.
5. Ask a follow-up question.
6. Send a general tutor message.
7. Record a voice clip and verify transcription.
8. Play TTS.
9. Add a second document and verify the expected session behavior.
10. Reload and verify persistence.
11. Check Neon rows for the workspace.
12. Check Vercel logs for errors.

### 10. Seed demo workspace

Create `apps/api/scripts/seed_demo.py`:

- Creates a demo user/workspace with a public-domain sample text or a short generated document.
- Runs the full bootstrap flow.
- Optionally expands one or two branches so the demo has depth.
- Prints the workspace URL and cookie instructions.

Keep the seed script idempotent or clearly destructive.

### 11. README

Update the root `README.md` with:

- Local setup: Neon dev branch, env vars, Alembic, API, worker, web.
- Test commands.
- Production deployment steps.
- Architecture summary.
- Known limitations.

## Acceptance criteria

- Recap works and can be read aloud.
- The app is deployed on Vercel and reachable from a public URL.
- The Vite frontend and FastAPI API are served from the same Vercel project.
- The worker daemon processes jobs in production.
- Uploads work in production.
- The production smoke test passes.
- The seeded demo workspace is available.
- README documents local and production setup.
- `PROGRESS.md` is updated with deployment URL, known issues, and next steps.

## Handoff notes

- Record the production URL, Vercel project name, and daemon status.
- Record any Vercel beta limitations encountered.
- Record the fallback used if Daemons were unavailable.
- Note follow-up work: UI localization, all 22 languages, quiz/spaced repetition, sharing, real auth.
