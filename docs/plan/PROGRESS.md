# Progress

## Current status

- **Phase:** Phase 0 — Sarvam Spike (blocked on live run; script ready)
- **Plan files written:** 2026-12-25
- **Next step:** Set `SARVAM_API_KEY` in the environment or a local `.env`, run `python apps/api/scripts/spike_sarvam.py`, then fill the live results in `docs/plan/phase-0-findings.md` and update the plan if any behavior differs.

## Completed

- Product concept and architecture agreed.
- Locked stack: React + Vite + TypeScript, FastAPI + SQLAlchemy + Alembic, Neon Postgres, Vercel deployment.
- Locked auth: anonymous signed cookie for the demo.
- Locked languages: 11-language set for content/voice; English UI.
- Locked agents: per-workspace `builder` + `tutor`, both attached to the workspace KB.
- Plan written in `docs/plan/`.
- Phase 0 spike script implemented at `apps/api/scripts/spike_sarvam.py` (KB/agent provisioning, critical KB file-add test, `MapPatch` structured output, web/hybrid builders, tutor streaming, STT/TTS, cleanup).
- Offline validation passed: `python apps/api/scripts/spike_sarvam.py --dry-run`; `MapPatch` schema is 2,186 bytes and agent settings match the plan.
- `docs/plan/phase-0-findings.md` written with static SDK/docs findings and the pending live-run checklist.
- `.gitignore` added for `.env`, spike state/results, and generated artifacts.

## Locked decisions

| Decision | Value |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind + `@xyflow/react` |
| Backend | FastAPI + SQLAlchemy 2.0 + Alembic + Pydantic v2 |
| Database | Neon Postgres, project `anveshan`, region `aws-ap-southeast-1` |
| Local DB | Neon `dev` branch |
| Production DB | Neon `main` branch |
| Production hosting | Vercel Services (beta) + Vercel Daemon (public beta) + Vercel Blob |
| Vercel region | `sin1` |
| Auth | Signed anonymous cookie |
| Languages | 11-language set; English UI |
| STT | `saaras:v4` |
| TTS | `bulbul:v4-flash` |
| Builder model | `sarvam-105b` (fallback `deepseekv4.1-flash-1017` if needed) |
| Tutor model | `sarvam-105b` |

## Open questions / risks

- **Phase 0 live run blocked:** `SARVAM_API_KEY` is not available in the environment or a local `.env`. All live Sarvam behaviors remain unverified; the script is ready to run once the key is set.
- Does adding a file to an already-attached Sarvam KB require an agent redeploy or session reset? Phase 0 must verify.
- Is `sarvam-105b` reliable for `MapPatch` structured output? Phase 0 must verify; fallback is DeepSeek flash for the builder.
- Does Sarvam STT accept browser WebM/Opus directly, or do we need WAV conversion?
- Which TTS speakers should be the defaults for each of the 11 languages? Candidate mapping is in `phase-0-findings.md`; live verification pending.
- Are Vercel Daemons available on the account/plan? If not, use Vercel Queues push mode or synchronous generation.
- Vercel Services and Daemons are beta; verify exact config in Phase 5.

## Phase tracker

| Phase | File | Status |
|---|---|---|
| 0 | `01-phase-0-sarvam-spike.md` | Blocked — script ready; live run pending key |
| 1 | `02-phase-1-foundation.md` | Not started |
| 2 | `03-phase-2-ingestion-initial-map.md` | Not started |
| 3 | `04-phase-3-expansion-followups.md` | Not started |
| 4 | `05-phase-4-tutor-voice.md` | Not started |
| 5 | `06-phase-5-polish-deploy.md` | Not started |

## Session log

### 2026-12-25 — Planning

- Wrote `docs/plan/00-overview.md` and phases 0–5.
- No application code written yet.
- Next: Phase 0 spike.

### 2026-12-25 — Phase 0 implementation (blocked on key)

- Implemented `apps/api/scripts/spike_sarvam.py` and `docs/plan/phase-0-findings.md`.
- Added `.gitignore` for `.env`, spike state/results, and generated artifacts.
- Offline `--dry-run` passed; no live Sarvam calls were made because `SARVAM_API_KEY` is not set.
- Decisions: no locked decisions changed; candidate TTS speaker mapping and fallback model are documented as pending live verification.
- Known issues: all live acceptance criteria remain pending; end-user sessions cannot be deleted via the API (cleanup caveat documented).
- Next: set `SARVAM_API_KEY`, run the spike script, record live results in `phase-0-findings.md`, then start Phase 1.

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
