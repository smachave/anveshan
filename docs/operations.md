# Operations

## Seed the demo workspace

`apps/api/scripts/seed_demo.py` creates a demo user/workspace through the public API, runs the full bootstrap flow, expands the first branch, and prints the workspace URL plus cookie instructions. It is idempotent via `apps/api/scripts/.demo_session.json`; pass `--force` to delete and recreate the demo workspace.

```bash
cd apps/api
uv run python scripts/seed_demo.py --base-url https://<production-url>
```

## Wipe all data (reset)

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
