# Phase 4 — Tutor Chat, Session Reset, and Voice

## Goal

Make the workspace conversational: a streaming tutor for general questions, a clean session-reset flow when an agent version changes, and voice input/output using Sarvam STT and TTS.

At the end of this phase, the user can ask general questions, talk to the guide, and hear answers in the workspace language.

## Prerequisites

- Phase 3 complete.
- Tutor agent provisioned with the workspace KB and web-search setting.
- Phase 0 findings for STT/TTS and streaming citations.

## Deliverables

- Streaming tutor endpoint and chat UI.
- Session reset handling with seeded context and user notice.
- Add-document endpoint, job, and UI.
- STT and TTS endpoints.
- Push-to-talk input and speaker playback.
- Tests for session retirement, add-document behavior, chat persistence, and voice endpoints.

## Tasks

### 1. Tutor session management

Create `services/tutor.py`:

- `get_active_tutor_session(workspace)` returns the active `sarvam_sessions` row.
- `create_tutor_session(workspace, user)`:
  - calls Sarvam `agent.sessions.create` with `end_user_id = user.id`, title = workspace title, metadata = `{workspace_id, role: "tutor"}`,
  - stores an active `sarvam_sessions` row with the agent version.
- `retire_tutor_session(workspace, reason)`:
  - marks the active row `retired`,
  - stores `retired_reason` and `retired_at`,
  - increments `workspace.session_epoch`.
- `restart_tutor_session(workspace, user, reason)`:
  - retire the old session,
  - create a new session,
  - build a compact seed summary from the last N messages and the current map state,
  - store it in `seed_summary`,
  - create a `workspace_events` row of type `session_restarted` with a user-facing message.

When is a restart needed?

- A web-only workspace gets its first document (KB attach changes the agent version).
- Agent instructions/settings/model change.
- Phase 0 shows that adding files to an attached KB requires a redeploy.

When is a restart not needed?

- Adding another document to an existing KB, if Phase 0 confirms no version change.
- Expanding branches (builder uses fresh sessions).
- Changing workspace language (passed per turn, no agent version change).

### 2. Seeding a new tutor session

After a restart, the new session has no memory of the old conversation. Seed it on the first turn:

- Build a context block:
  - workspace title, mode, language,
  - a short summary of the last 6–10 messages,
  - the current map outline: root and explored branches with one-line hooks,
  - any open user question.
- Prepend this block to the first user message in the new session, clearly marked as context from the previous session.
- Do not show the context block in the UI chat transcript.

Keep the seed under roughly 2,000 tokens.

### 3. Streaming tutor endpoint

`POST /api/workspaces/{id}/ask`

Body:

```json
{
  "message": "Explain the main argument in simpler terms",
  "node_id": "optional uuid"
}
```

Behavior:

- Verify ownership and workspace status `ready`.
- Reject with `409` if an active job is running.
- Save the user message.
- Get or create the active tutor session.
- Build the tutor prompt:
  - workspace title, mode, target language,
  - selected node context if `node_id` is provided,
  - instructions to answer conversationally, use the KB/web according to mode, cite sources, keep it concise, and not mutate the map.
- Stream the Sarvam turn.
- Proxy events to the browser as SSE:
  - `text-delta` → `event: delta` with `{text}`,
  - `data-citations` → collect KB/web citations for the assistant message; strip `[cite:<id>]` markers from displayed text,
  - `error` → `event: error`,
  - `finish` → collect final text and citations, save the assistant message, send `event: done`.
- `turns.get().output_citations` is not populated for non-structured tutor turns; collect citations from `data-citations` events. Later turns may reuse a citation without re-emitting `data-citations`; resolve across the session or via the KB citation endpoints.
- If the client disconnects, log it; the Sarvam turn may continue. Do not save a partial assistant message unless the turn completed.

### 4. Chat UI

Add a chat section to the guide panel:

- Messages list with user/assistant bubbles.
- Assistant messages render Markdown.
- Citations appear under assistant messages as source chips/links.
- Streaming text appears token by token.
- Input with send button.
- When a node is selected, show a small context chip “Asking about: {node.title}” with a clear button.
- When no node is selected, chat is general workspace Q&A.
- Disable input while a map job is running or a tutor turn is streaming.
- Show errors with a retry action.

### 5. Session reset notice

When `workspace_events` contains a `session_restarted` event newer than the last seen event:

- Show a dismissible banner at the top of the workspace:
  - “New source added. The guide has been restarted to use it. Your map and chat history are still here.”
- Keep the full chat transcript visible.
- The next message uses the new session with the seed context.

Add `POST /api/workspaces/{id}/events/{event_id}/dismiss` or store dismissed event IDs client-side. Client-side dismissal is fine for MVP.

### 6. STT endpoint

`POST /api/voice/transcribe`

- Multipart audio file and optional `language_code`.
- Phase 0 confirmed browser WebM/Opus works directly with `saaras:v4`; send it directly (no WAV conversion needed).
- Call `saaras:v4` with `mode="transcribe"` and the language code (or auto).
- Return `{ "transcript": "...", "language_code": "..." }`.
- Enforce a max audio size/duration (for example 60 seconds).

### 7. TTS endpoint

`POST /api/voice/speak`

Body:

```json
{
  "text": "Short answer text",
  "language_code": "hi-IN",
  "speaker": "optional speaker id"
}
```

- Use the workspace `tts_speaker` if no speaker is provided.
- Call `bulbul:v4-flash`.
- Decode the base64 audio and return `audio/wav` (or the format returned by Sarvam).
- Limit text length (for example 1,500 characters).
- Do not synthesize raw Markdown; strip Markdown formatting first.

### 8. Voice UI

- Push-to-talk button in the chat input:
  - click to start recording, click again to stop (simpler than hold-to-talk on mobile),
  - show recording state and elapsed time,
  - upload to `/api/voice/transcribe`,
  - insert transcript into the chat input; do not auto-send.
- Speaker button on assistant messages and guide explanations:
  - calls `/api/voice/speak`,
  - plays the returned audio,
  - shows playing/loading state,
  - stops previous audio when a new one starts.
- Language selector in the workspace header:
  - changes `language_code` and `tts_speaker`,
  - affects future turns, not existing content.
- Show a clear error if microphone permission is denied or STT fails.

### 9. Add document flow

Implement `POST /api/workspaces/{id}/documents` and the `add_document` job.

Endpoint:

- Multipart `file`.
- Verify ownership, workspace status `ready`, and no active job.
- Validate file type and size.
- Save the file to storage and create a `documents` row.
- Enqueue `add_document`.
- Return `202 {job_id, session_will_restart}`.

Job:

- If the workspace already has a KB (`document` or `hybrid`):
  - upload the file to the same KB,
  - wait until `ready`,
  - update `documents.sarvam_file_id`, status, and `parsed_outline`,
  - Phase 0 confirmed: no agent version change and no tutor session restart; the same session sees the new file,
  - create a `source_added` workspace event.
- If the workspace is `web`:
  - create a KB,
  - upload the file and wait until `ready`,
  - attach the KB to both builder and tutor,
  - save and deploy both agents,
  - update workspace mode to `hybrid`,
  - restart the tutor session and create a `session_restarted` notice.
- Do not rebuild the map automatically. The new source is available for future expansions.
- Reuse existing KB/document IDs on retry.

UI:

- Enable the “Add source” button in the workspace header.
- Upload modal with file dropzone and progress.
- After completion, refresh the workspace snapshot and show the notice.
- If the session restarted, show the session reset banner.

### 10. Tests

Backend:

- Tutor session creation stores active session.
- Retiring a session marks it retired and increments `session_epoch`.
- Restarting creates a new session and a `session_restarted` event.
- Seed context is prepended only to the first turn after restart.
- Chat messages persist across session restarts.
- Adding a document to an existing KB uploads to the same KB and does not restart the session (Phase 0 confirmed no version change).
- Adding the first document to a web-only workspace attaches the KB, updates mode to `hybrid`, and restarts the session.
- STT endpoint returns transcript with a mocked Sarvam client.
- TTS endpoint returns audio bytes with a mocked Sarvam client.
- `/ask` returns `409` while a job is active.

Frontend:

- Streaming chat renders deltas and final message.
- Session reset banner appears and can be dismissed.
- Push-to-talk inserts transcript into input.
- Speaker button plays audio and shows loading state.
- Language selector updates workspace settings.

## Acceptance criteria

- General tutor chat streams responses and persists messages.
- Selecting a node and asking a question includes node context.
- A simulated session restart retires the old session, creates a new one, seeds context, and shows the banner.
- The map and chat transcript remain visible after a restart.
- Adding a second document to an existing KB keeps the tutor session (Phase 0 confirmed no version change), and the new document is available for later expansions.
- Adding the first document to a web-only workspace switches it to hybrid and shows the session reset notice.
- STT transcribes a recorded clip and inserts the text.
- TTS plays an assistant answer in English and Hindi.
- Language selection works for the 11-language set.
- Tests pass.
- `PROGRESS.md` is updated.

## Handoff notes

- Record STT/TTS latency and audio format details.
- Phase 0 confirmed WebM/Opus works directly; record latency.
- Use the 11-language default speakers from Phase 0 (`00-overview.md` / `phase-0-findings.md`).
- Note any issues with streaming citations (`data-citations` events; `[cite:<id>]` markers).
- Phase 5 adds recap, polish, and Vercel deployment.
