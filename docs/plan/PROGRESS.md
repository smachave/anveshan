# Progress

## Current status

- **Phase:** Phase 0 — Sarvam Spike (complete)
- **Plan files written:** 2026-12-25
- **Next step:** Start Phase 1 in a fresh session. Read `00-overview.md`, `PROGRESS.md`, `02-phase-1-foundation.md`, and `phase-0-findings.md`.

## Completed

- Product concept and architecture agreed.
- Locked stack: React + Vite + TypeScript, FastAPI + SQLAlchemy + Alembic, Neon Postgres, Vercel deployment.
- Locked auth: anonymous signed cookie for the demo.
- Locked languages: 11-language set for content/voice; English UI.
- Locked agents: per-workspace `builder` + `tutor`, both attached to the workspace KB.
- Plan written in `docs/plan/`.
- Phase 0 spike script implemented at `apps/api/scripts/spike_sarvam.py` (KB/agent provisioning, critical KB file-add test, `MapPatch` structured output, web/hybrid builders, tutor streaming, STT/TTS, cleanup).
- Offline validation passed: `python apps/api/scripts/spike_sarvam.py --dry-run`; `MapPatch` schema is 2,186 bytes and agent settings match the plan.
- Phase 0 live run completed (~119s); all created sessions, agents, and the KB were deleted (`all_deleted: true`).
- Critical KB file-add test **PASS**: same tutor session saw document B after it became `ready` (~2.7s); no agent version change; no session reset; fallback not needed.
- `sarvam-105b` `MapPatch` structured output was unreliable (nullable fields returned as string `"null"`; expand failed with a schema validation error/retry loop hitting `max_tokens_per_turn`). Fallback `deepseekv4.1-flash-1017` passed initial and expand; builder model changed to `deepseekv4.1-flash-1017`.
- Citations recorded: `data-citations` stream events (KB `type: "kb"`, web `type: "web"`), `data-output.data.citations` for some structured KB turns; `turns.get().output_citations` is null for non-structured tutor/web/hybrid turns.
- STT `saaras:v4` accepted WAV and browser WebM/Opus directly; TTS `bulbul:v4-flash` worked for English/Hindi and all 11 default speakers.
- `docs/plan/phase-0-findings.md` updated with live results, payload shapes, timings, decisions, and Phase 1 handoff notes.
- `docs/plan/00-overview.md` updated with builder model, default TTS speakers, KB file-add behavior, and Sarvam integration notes.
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
| STT | `saaras:v4` (accepts browser WebM/Opus directly) |
| TTS | `bulbul:v4-flash` |
| Builder model | `deepseekv4.1-flash-1017` (Phase 0: `sarvam-105b` unreliable for `MapPatch`) |
| Tutor model | `sarvam-105b` |
| TTS speakers | 11-language defaults in `00-overview.md` / `phase-0-findings.md` |

## Open questions / risks

- Tutor `sarvam-105b` sometimes appends an English meta sentence after Hindi/Tamil answers; prompt it to respond only in the target language.
- Later tutor turns may reuse a `[cite:<id>]` marker without re-emitting a `data-citations` event; collect citations across the session or resolve `cite_id` via the KB citation endpoints.
- `turns.get().output_citations` is not populated for non-structured tutor/web/hybrid turns; collect citations from `data-citations` events and `data-output.data.citations`.
- Are Vercel Daemons available on the account/plan? If not, use Vercel Queues push mode or synchronous generation.
- Vercel Services and Daemons are beta; verify exact config in Phase 5.

## Phase tracker

| Phase | File | Status |
|---|---|---|
| 0 | `01-phase-0-sarvam-spike.md` | Complete |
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

### 2026-12-25 — Phase 0 live run

- Live run completed in ~119s; cleanup deleted all 5 sessions, 4 agents, and the KB (`all_deleted: true`).
- Critical KB file-add test **PASS**: same session saw document B after ~2.7s; no agent version change; no session reset; fallback not needed.
- `sarvam-105b` `MapPatch` structured output unreliable (string `"null"` for nullable fields; expand failed with schema validation error/retry loop hitting `max_tokens_per_turn`). `deepseekv4.1-flash-1017` passed initial and expand; builder model changed to `deepseekv4.1-flash-1017`.
- Citations arrive in `data-citations` events (KB `type: "kb"`, web `type: "web"`); `data-output.data.citations` appears for some structured KB turns; `turns.get().output_citations` is null for non-structured tutor/web/hybrid turns. Tutor text includes `[cite:<id>]` markers; later turns may reuse a citation without a new event.
- STT WAV and WebM/Opus both work directly; TTS English/Hindi and all 11 default speakers work.
- Files changed: `docs/plan/phase-0-findings.md`, `docs/plan/00-overview.md`, `docs/plan/PROGRESS.md`, `docs/plan/03-phase-2-ingestion-initial-map.md`, `docs/plan/04-phase-3-expansion-followups.md`, `docs/plan/05-phase-4-tutor-voice.md`.
- Next: start Phase 1.

## How to update this file

At the end of each session, add:

- what was completed,
- files changed,
- decisions made,
- known issues,
- next step.

Keep it short and factual. Future sessions rely on this file.
