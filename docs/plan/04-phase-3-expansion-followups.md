# Phase 3 — Branch Expansion and Follow-ups

## Goal

Implement the core learning loop: the user selects a branch or asks a follow-up question, the builder agent explains that branch and adds only its direct children, and the map updates in place.

At the end of this phase, the user can go deeper branch by branch, with sources and guardrails.

## Prerequisites

- Phase 2 complete.
- Initial map renders and persists.
- Builder agent is provisioned with the workspace KB and web-search setting.

## Deliverables

- `POST /api/workspaces/{id}/expand` and `expand_node` job.
- Expand prompt, patch validation, deduplication, depth/budget enforcement.
- Full guide panel with explanation, key points, sources, suggested questions, and follow-up input.
- React Flow updates with new children and fit-to-new-nodes behavior.
- Tests for expansion rules and concurrency.

## Tasks

### 1. Expand endpoint

`POST /api/workspaces/{id}/expand`

Body:

```json
{
  "node_id": "uuid",
  "question": "optional follow-up question"
}
```

Behavior:

- Verify workspace ownership.
- Verify node belongs to the workspace.
- Reject if workspace is not `ready`.
- Reject with `409` if an active job exists for the workspace.
- Reject if the node is already at max depth and has no room for children? No — still allow explanation-only expansion if the node has not been explored. At depth 5, children must be empty.
- Enqueue `expand_node` with `{node_id, question}`.
- Return `202 {job_id}`.

### 2. Expand job

`expand_node` handler:

1. Load workspace, target node, ancestors, and existing children.
2. Compute:
   - target depth,
   - remaining node budget (`80 - current_node_count`),
   - whether children are allowed (`depth < 5` and budget > 0).
3. Create a fresh builder session.
4. Build the expand prompt:
   - workspace title, mode, target language,
   - target node title and hook,
   - ancestor path (root → target),
   - existing child titles (to avoid duplicates),
   - user question if present,
   - current depth and remaining budget,
   - instructions:
     - explain the target node concisely,
     - answer the user’s question if present,
     - return 0–5 direct children only,
     - do not repeat existing children or the parent,
     - if the answer does not create genuine sub-topics, return zero children,
     - cite sources,
     - respond in the target language.
5. Call the builder with the `MapPatch` schema.
6. Read `structured_output` and citations from `data-output.data.citations` plus `data-citations` events (and `turns.get()` fields).
7. Validate the patch.
8. In one transaction:
   - update the target node: `explanation`, `key_points`, `explored_at`, `updated_at`,
   - insert new children with `depth = target.depth + 1`,
   - insert sources,
   - create a `map_events` row (`type=expand_node`),
   - create a guide message summarizing what was added,
   - if a user question was provided, create a user message,
   - increment `graph_version`.
9. Mark the job done.

If the builder fails or the patch is invalid:

- Retry once if attempts remain.
- Otherwise mark the job failed and leave the map unchanged.
- Create a workspace event or error message the UI can show.

### 3. Expand patch validation

Create `validate_expand_patch(patch, workspace, target_node, existing_children)`:

- `action` must be `expand`.
- `target_node_id` must equal the requested node ID.
- `root` must be null.
- `target_explanation` must be non-empty.
- `key_points` max 5.
- `children` max 5.
- If target depth is 5 or budget is 0, force `children = []`.
- Truncate children to remaining budget.
- Drop children whose normalized title matches:
  - the parent title,
  - any existing child title,
  - another child in the same patch.
- Drop children with empty titles or hooks.
- Resolve source refs; store verified citations.
- Return a normalized patch.

### 4. Source handling

- Store verified citations from the turn's `data-citations` events and `data-output.data.citations` as `sources` rows linked to the target node.
- Attach the same sources to new children unless per-child refs can be matched reliably.
- For document citations, store filename/title and location if available.
- For web citations, store URL and title.
- Deduplicate sources per node by `(kind, url/title, quote)`.

### 5. Frontend — guide panel

Replace the Phase 2 placeholder with the full guide panel.

For the selected node:

- Title and hook.
- Explored badge.
- Explanation rendered as Markdown.
- Key points as a short list.
- Sources list:
  - document sources show filename/location and quote,
  - web sources show title and external link.
- Suggested questions as clickable chips.
- “Explore this branch” button if not explored.
- “Go deeper” state if explored and has children.
- Follow-up input:
  - placeholder “Ask about {node.title}…”
  - submit calls `/expand` with `{node_id, question}`.
  - while a job is running, disable input and show a progress indicator.
- If the node is at max depth, show “Deepest level reached” and still allow explanation-only follow-ups.

### 6. Frontend — map updates

- When an expansion job completes:
  - refetch the workspace snapshot,
  - merge new nodes and edges,
  - fit the view to the target node and its new children,
  - keep the target node selected,
  - show a subtle animation/highlight on new nodes.
- While a job is running:
  - show a spinner on the target node,
  - disable other explore actions,
  - show “Researching this branch…” in the guide panel.
- If the job fails:
  - show an error in the guide panel with a retry button,
  - leave the map unchanged.

### 7. Suggested questions

- Clicking a suggested question on a node:
  - fills the follow-up input and submits it as an expand request, or
  - opens the input with the question prefilled.
- Use prefilled input for MVP so the user can edit before sending.

### 8. Concurrency and idempotency

- The partial unique index on active jobs prevents two expansions in one workspace.
- API returns `409` with the active job ID.
- UI disables actions while a job is active.
- If a job is retried after a partial failure, the transaction rollback ensures no duplicate nodes.
- Add `created_by_job_id` to nodes and check it before inserting children on retry.

### 9. Tests

Backend:

- Expand validation:
  - target mismatch fails,
  - empty explanation fails,
  - duplicate child titles are dropped,
  - parent-title child is dropped,
  - children are truncated at max 5,
  - children are forced empty at depth 5,
  - children are truncated to remaining budget.
- Expand job updates target node and inserts children in one transaction.
- Failed expand leaves target node unchanged.
- Active job returns `409`.
- Source deduplication works.

Frontend:

- Selecting a branch shows explanation, key points, sources, and suggested questions.
- Submitting a follow-up calls `/expand` and updates the map.
- New nodes appear and the view fits them.
- Error state shows retry.

## Acceptance criteria

- Clicking “Explore” on a branch adds an explanation, key points, and 0–5 children.
- Asking a follow-up question updates the branch explanation and adds children only when appropriate.
- No duplicate child titles appear under a parent.
- Depth 5 and 80-node limits are enforced.
- Sources are visible for expanded nodes.
- A second expansion request while one is running returns `409` and the UI blocks it.
- Failed expansions do not change the map.
- Reloading restores all expanded nodes and explanations.
- Tests pass.
- `PROGRESS.md` is updated.

## Handoff notes

- Record typical expansion latency and token usage.
- Record whether the model respects “0 children when no new sub-topic” reliably.
- Note any issues with citation attribution per child.
- Builder uses `deepseekv4.1-flash-1017` (Phase 0); `sarvam-105b` was unreliable for `MapPatch`.
- Phase 4 adds general tutor chat, session reset handling, and voice.
