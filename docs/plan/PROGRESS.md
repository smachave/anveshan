# Progress

## Current status

- **Phase:** Phase 0 — Sarvam Spike (not started)
- **Plan files written:** 2026-12-25
- **Next step:** Run Phase 0 in a fresh session.

## Completed

- Product concept and architecture agreed.
- Locked stack: React + Vite + TypeScript, FastAPI + SQLAlchemy + Alembic, Neon Postgres, Vercel deployment.
- Locked auth: anonymous signed cookie for the demo.
- Locked languages: 11-language set for content/voice; English UI.
- Locked agents: per-workspace `builder` + `tutor`, both attached to the workspace KB.
- Plan written in `docs/plan/`.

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

- Does adding a file to an already-attached Sarvam KB require an agent redeploy or session reset? Phase 0 must verify.
- Is `sarvam-105b` reliable for `MapPatch` structured output? Phase 0 must verify; fallback is DeepSeek flash for the builder.
- Does Sarvam STT accept browser WebM/Opus directly, or do we need WAV conversion?
- Which TTS speakers should be the defaults for each of the 11 languages?
- Are Vercel Daemons available on the account/plan? If not, use Vercel Queues push mode or synchronous generation.
- Vercel Services and Daemons are beta; verify exact config in Phase 5.

## Phase tracker

| Phase | File | Status |
|---|---|---|
| 0 | `01-phase-0-sarvam-spike.md` | Not started |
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

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
