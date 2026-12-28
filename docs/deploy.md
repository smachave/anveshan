# Deployment

Production runs on Vercel: Vercel Services (beta) for the Vite frontend and FastAPI API, and a Vercel Daemon (public beta) for the worker. `vercel.json` at the repo root defines:

- `services.web` → `apps/web` (Vite, SPA fallback to `/index.html`)
- `services.api` → `apps/api` (`app.main:app`, FastAPI)
- `daemons.worker` → `apps/api/Dockerfile`, command `python -m app.worker`, one instance in `sin1`
- Top-level rewrites: `/api/*` → `api`, everything else → `web`

Production URL: https://anveshan-livid.vercel.app

## Automated deployment (GitHub Actions)

`.github/workflows/ci-cd.yml` runs on every pull request and every push to `master`:

- `test-api` — runs `uv run pytest` against a throwaway Postgres service container (no Neon or Sarvam credentials needed).
- `test-web` — runs `npm test` and `npm run build` on Node 22.
- `deploy` — only on pushes to `master`, after both test jobs pass: links the Vercel project, runs `alembic upgrade head` against Neon `main`, deploys with `vercel deploy --prod --yes` (remote build), and checks `/api/health`.

Add these repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `VERCEL_TOKEN` | Vercel account token scoped to team `saurabh-20a5` |
| `VERCEL_ORG_ID` | `team_bP2dZ5GAAFqmwfuMlX5SJ5bf` (from `.vercel/project.json`) |
| `VERCEL_PROJECT_ID` | `prj_OML289g4dwXpSBEDsp1CaO5UrF5i` (from `.vercel/project.json`) |
| `DATABASE_URL_DIRECT` | Neon `main` direct connection string |

Application secrets stay in Vercel; the workflow only needs the four secrets above. Migrations run before the deploy, so keep them additive and backward-compatible. If the Vercel project is also connected to GitHub's Git integration, disable automatic Git deployments so it does not race with the workflow.

## Manual deployment (fallback)

### 1. Link and provision

```bash
vercel link --yes --scope <team> --project anveshan
vercel blob create-store anveshan-uploads --access private --region sin1 --yes
```

The Blob store connection adds `BLOB_READ_WRITE_TOKEN` to the project.

### 2. Environment variables (Production)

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

### 3. Migrate the production database

Run Alembic against the Neon `main` direct connection string before deploying:

```bash
cd apps/api
DATABASE_URL_DIRECT="<neon-main-direct-url>" uv run alembic upgrade head
```

### 4. Deploy

```bash
vercel --prod --yes
```

Verify:

```bash
vercel daemons inspect worker
vercel logs --deployment <production-url> --since 10m
curl https://<production-url>/api/health
```

On Windows, local `vercel build` can fail with an EPERM symlink error in the Vercel CLI cache; use the remote build (`vercel --prod`) or a non-Windows environment.
