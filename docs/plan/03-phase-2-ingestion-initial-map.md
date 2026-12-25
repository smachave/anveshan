# Phase 2 — Ingestion and Initial Map

## Goal

Turn a provisioned workspace into a learning map: fetch the document outline, call the builder agent for an initial map, validate and persist the patch, and render the map with React Flow.

At the end of this phase, the user sees a root node and 4–6 top-level branches. No branch is expanded yet.

## Prerequisites

- Phase 1 complete.
- A provisioned document, web, or hybrid workspace.
- `phase-0-findings.md` available for citation shapes and model behavior.

## Deliverables

- Initial map generation in the `bootstrap_workspace` job.
- `MapPatch` Pydantic schema and validator.
- React Flow canvas with custom nodes and automatic layout.
- Library and workspace pages showing the initial map.
- Tests for initial patch validation and persistence.

## Tasks

### 1. MapPatch schema and validator

Create Pydantic models matching `00-overview.md`:

- `SourceRef`
- `ChildBranch`
- `RootInfo`
- `MapPatch`

Use `extra="forbid"` and length limits. Build the JSON Schema for the builder agent from this model. Verify the schema stays under 16 KB and uses only supported JSON Schema keywords.

Create `validate_initial_patch(patch, workspace)`:

- `action` must be `initial`.
- `target_node_id` must be null.
- `root` must be present.
- `target_explanation` must be null.
- `key_points` must be empty.
- `children` must have 3–6 items.
- Normalize titles and drop duplicates.
- Return a normalized patch or raise a validation error.

### 2. Document outline

For document/hybrid workspaces, after the KB file is `ready`:

- Fetch parsed markdown with the Sarvam KB files API.
- Build a compact outline:
  - headings,
  - first sentence of each section,
  - cap at roughly 8,000–12,000 characters.
- Store it in `documents.parsed_outline`.
- If parsing fails, log the error and continue with the KB alone.

The outline helps the builder survey a long document without reading every chunk.

### 3. Initial map builder call

Extend `bootstrap_workspace` after agent provisioning:

1. Set workspace status `building_map`.
2. Create a fresh builder session.
3. Build the initial prompt:
   - workspace title and mode,
   - target language,
   - user prompt if web/hybrid,
   - document outline if present,
   - instructions to return only the root and 3–6 top-level branches,
   - instructions not to include explanations or grandchildren,
   - instructions to cite sources and respond in the target language.
4. Call the builder with the `MapPatch` schema.
5. Read `structured_output` and citations from `data-output.data.citations` plus `data-citations` events (and `turns.get()` fields).
6. Validate the patch.
7. In one transaction:
   - create the root node (`depth=0`, `origin=root`),
   - create child nodes (`depth=1`, `origin` based on mode/citations),
   - create sources from the turn citations,
   - create a `map_events` row (`type=initial_map`),
   - create an assistant guide message summarizing the map,
   - set `graph_version = 1`,
   - set workspace status `ready`.
8. Mark the job done.

If the builder fails or the patch is invalid:

- Retry once if the job has attempts remaining.
- Otherwise set workspace status `error` and store a clear error message.
- Do not create partial nodes.

### 4. Source handling

- Store every verified citation from the turn's `data-citations` events and `data-output.data.citations` (not only `turns.get().output_citations`) as a `sources` row.
- Determine `kind`:
  - `web` if it has a URL,
  - `document` otherwise.
- Attach sources to the root and/or branches. For MVP, attaching all turn citations to the root and each branch is acceptable.
- If a citation includes a filename or page, store it in `title`/`location`.
- Do not invent URLs. Drop malformed URLs.

### 5. Frontend — workspace map

Add React Flow (`@xyflow/react`) to the workspace page.

Components:

- `MindMapCanvas`
  - receives nodes and edges from the workspace snapshot,
  - lays out the tree left-to-right using `dagre` or `elkjs`,
  - uses `fitView` with padding,
  - includes `Controls`, `MiniMap`, and `Background`.
- `MindMapNode`
  - root variant and branch variant,
  - shows title, hook, source count, and explored badge,
  - shows an “Explore” button (disabled until Phase 3),
  - handles selection.
- `WorkspaceHeader`
  - title, mode badge, language selector, progress (`explored / total`),
  - “Add source” button (disabled until Phase 4),
  - “Recap” button (disabled until Phase 5).
- `GuidePanel`
  - shows the selected node’s title, hook, and suggested questions,
  - shows a placeholder for explanation/key points (filled in Phase 3),
  - shows sources for the selected node.

Behavior:

- On load, fetch `GET /api/workspaces/{id}`.
- While workspace status is `queued`, `provisioning`, `ingesting`, or `building_map`, poll every 1.5 seconds and show progress.
- When `ready`, render the map.
- Selecting a node updates the guide panel.
- Clicking the background clears selection and shows the workspace overview.
- Reloading the page restores the same map.

### 6. Frontend — library page

- Show workspace cards with title, mode, language, node count, and last updated.
- Show status badges for provisioning/building/error.
- Clicking a card opens the workspace.
- After creating a workspace, navigate to the workspace page and show the loading state.

### 7. Loading and error states

- “Reading your document…” during ingestion.
- “Building your starting map…” during initial generation.
- “Researching the topic…” for web-only workspaces.
- Error state with the message and a retry button that re-enqueues `bootstrap_workspace` if no resources were created, or a clear instruction if manual cleanup is needed.
- Empty state if the map has no nodes.

### 8. Tests

Backend:

- Initial patch validation:
  - valid patch passes,
  - fewer than 3 children fails,
  - more than 6 children fails,
  - root missing fails,
  - target_explanation present fails,
  - duplicate child titles are dropped.
- Initial map persistence creates root, children, sources, map event, and guide message.
- Failed builder call leaves no partial nodes.

Frontend:

- Canvas renders root and branches.
- Selecting a node updates the guide panel.
- Loading state appears while polling.
- Reload restores the map.

## Acceptance criteria

- A document workspace reaches `ready` and shows a root + 4–6 branches.
- A web-only workspace reaches `ready` using web research.
- A hybrid workspace uses both the document and web.
- The initial map has no grandchildren.
- Each branch has a title, hook, and suggested questions.
- Sources are stored and visible for the selected node.
- Reloading the workspace restores the same map.
- Invalid or failed patches do not create partial nodes.
- Tests pass.
- `PROGRESS.md` is updated.

## Handoff notes

- Record the actual initial-map latency for document, web, and hybrid modes.
- Record any citation-shape issues.
- Phase 0 already found `sarvam-105b` unreliable for `MapPatch`; the builder uses `deepseekv4.1-flash-1017`.
- Phase 3 adds branch expansion, follow-up questions, and the full guide panel.
