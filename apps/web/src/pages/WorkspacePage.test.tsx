import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  expandNode,
  getWorkspace,
  retryWorkspace,
  updateWorkspace,
} from '../api/client'
import type {
  JobRecord,
  NodeRecord,
  SourceRecord,
  WorkspaceSnapshot,
} from '../types'
import WorkspacePage from './WorkspacePage'

vi.mock('../api/client', () => ({
  getWorkspace: vi.fn(),
  retryWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  expandNode: vi.fn(),
}))

function makeNode(
  id: string,
  title: string,
  depth: number,
  parentId: string | null,
  overrides: Partial<NodeRecord> = {},
): NodeRecord {
  return {
    id,
    workspace_id: 'ws-1',
    parent_id: parentId,
    title,
    title_normalized: title.toLowerCase(),
    hook: `${title} hook`,
    explanation: null,
    key_points: [],
    suggested_questions: [],
    depth,
    sort_order: 0,
    origin: depth === 0 ? 'root' : 'web',
    explored_at: null,
    created_by_job_id: 'job-1',
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

function makeSource(
  id: string,
  nodeId: string,
  overrides: Partial<SourceRecord> = {},
): SourceRecord {
  return {
    id,
    workspace_id: 'ws-1',
    node_id: nodeId,
    kind: 'web',
    title: 'Photosynthesis - NCBI',
    url: 'https://example.com/photosynthesis',
    document_id: null,
    location: null,
    quote: 'Plants convert light into chemical energy.',
    verified: true,
    created_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 'job-1',
    workspace_id: 'ws-1',
    type: 'bootstrap_workspace',
    status: 'running',
    payload: {},
    result: null,
    error_message: null,
    attempts: 0,
    max_attempts: 3,
    run_after: '2026-12-25T00:00:00Z',
    locked_at: '2026-12-25T00:00:00Z',
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

function makeSnapshot(
  status: WorkspaceSnapshot['workspace']['status'],
  options: {
    withMap?: boolean
    nodes?: NodeRecord[]
    sources?: SourceRecord[]
    activeJob?: JobRecord | null
    lastJob?: JobRecord | null
  } = {},
): WorkspaceSnapshot {
  const withMap = options.withMap ?? status === 'ready'
  const root = makeNode('node-root', 'Photosynthesis', 0, null, {
    hook: 'How plants turn sunlight into food.',
    suggested_questions: ['Why is photosynthesis important?'],
  })
  const branchOne = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
    hook: 'Capturing sunlight in the thylakoid.',
    suggested_questions: ['What happens in photosystem II?'],
  })
  const branchTwo = makeNode('node-2', 'Calvin Cycle', 1, 'node-root', {
    hook: 'Turning carbon dioxide into sugar.',
  })
  const nodes = options.nodes ?? (withMap ? [root, branchOne, branchTwo] : [])
  const sources =
    options.sources ??
    (withMap
      ? [
          makeSource('source-1', 'node-root'),
          makeSource('source-2', 'node-1', {
            kind: 'document',
            title: 'biology-notes.pdf',
            url: null,
            location: 'Page 4',
            quote: 'Light reactions occur in the thylakoid membrane.',
          }),
        ]
      : [])

  return {
    workspace: {
      id: 'ws-1',
      user_id: 'user-1',
      title: 'Photosynthesis',
      description: 'Teach me photosynthesis',
      mode: 'web',
      status,
      language_code: 'en-IN',
      tts_speaker: 'aparna_en_edtech',
      kb_id: null,
      builder_agent_id: status === 'provisioning' ? null : 'agent-1',
      tutor_agent_id: status === 'provisioning' ? null : 'agent-2',
      builder_version: status === 'provisioning' ? null : 1,
      tutor_version: status === 'provisioning' ? null : 1,
      session_epoch: 1,
      graph_version: withMap ? 1 : 0,
      error_message: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
      node_count: nodes.length,
    },
    documents: [],
    nodes,
    sources,
    messages: [],
    active_job:
      options.activeJob !== undefined
        ? options.activeJob
        : status === 'provisioning'
          ? makeJob()
          : null,
    last_job: options.lastJob ?? null,
    notices: [],
    session: null,
  }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/workspaces/ws-1']}>
      <Routes>
        <Route path="/workspaces/:id" element={<WorkspacePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('WorkspacePage', () => {
  beforeEach(() => {
    vi.mocked(getWorkspace).mockReset()
    vi.mocked(retryWorkspace).mockReset()
    vi.mocked(updateWorkspace).mockReset()
    vi.mocked(expandNode).mockReset()
  })

  it('shows a loading state while polling and renders the map when ready', async () => {
    vi.mocked(getWorkspace)
      .mockResolvedValueOnce(makeSnapshot('provisioning'))
      .mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    expect(await screen.findByTestId('workspace-status')).toHaveTextContent(
      'provisioning',
    )
    expect(screen.getByText('Researching the topic…')).toBeInTheDocument()
    expect(screen.getByText(/Active job: bootstrap_workspace/i)).toBeInTheDocument()

    expect(
      await screen.findByTestId('mind-map-canvas', {}, { timeout: 4000 }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('workspace-status')).toHaveTextContent('ready')
    expect(vi.mocked(getWorkspace).mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('renders the root and branches on the canvas', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    expect(await screen.findByTestId('mind-map-canvas')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-root')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toBeInTheDocument()
    expect(screen.getByText('Light Reactions')).toBeInTheDocument()
    expect(screen.getByText('Calvin Cycle')).toBeInTheDocument()
    expect(screen.getByText('0 / 3 explored')).toBeInTheDocument()
  })

  it('updates the guide panel when a node is selected', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    const branch = await screen.findByTestId('mindmap-node-node-1')
    fireEvent.click(branch)

    const panel = screen.getByTestId('guide-panel')
    expect(panel).toHaveTextContent('Light Reactions')
    expect(panel).toHaveTextContent('Capturing sunlight in the thylakoid.')
    expect(panel).toHaveTextContent('What happens in photosystem II?')
    expect(panel).toHaveTextContent(
      'Explanation and key points will appear here after you explore this branch.',
    )
    expect(panel).toHaveTextContent('biology-notes.pdf')
    expect(panel).toHaveTextContent('Page 4')
    expect(panel).toHaveTextContent(
      'Light reactions occur in the thylakoid membrane.',
    )

    fireEvent.click(screen.getByTestId('mindmap-node-node-root'))
    expect(panel).toHaveTextContent('How plants turn sunlight into food.')
    expect(panel).toHaveTextContent('Why is photosynthesis important?')
    expect(panel).toHaveTextContent('Photosynthesis - NCBI')
  })

  it('shows explanation, key points, sources, and suggested questions for an explored branch', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      explanation:
        '## Light reactions\n\nThey happen in the **thylakoid** membrane.',
      key_points: ['Captures sunlight', 'Produces ATP'],
      suggested_questions: ['What is the electron transport chain?'],
      explored_at: '2026-12-25T00:05:00Z',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1', {
      hook: 'The first photosystem.',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('guide-panel')
    expect(panel).toHaveTextContent('Light reactions')
    expect(panel).toHaveTextContent('thylakoid')
    expect(panel).toHaveTextContent('Captures sunlight')
    expect(panel).toHaveTextContent('Produces ATP')
    expect(panel).toHaveTextContent('biology-notes.pdf')
    expect(panel).toHaveTextContent('Page 4')
    expect(panel).toHaveTextContent('Explored')
    expect(panel).toHaveTextContent('Go deeper')
    expect(
      within(panel).getByRole('button', {
        name: 'What is the electron transport chain?',
      }),
    ).toBeInTheDocument()
  })

  it('submits a follow-up, shows progress, and updates the map with new nodes', async () => {
    const user = userEvent.setup()
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
    })
    const branchTwo = makeNode('node-2', 'Calvin Cycle', 1, 'node-root', {
      hook: 'Turning carbon dioxide into sugar.',
    })
    const initial = makeSnapshot('ready', {
      nodes: [root, branch, branchTwo],
    })
    const activeJob = makeJob({
      id: 'job-expand',
      type: 'expand_node',
      status: 'running',
      payload: { node_id: 'node-1', question: 'Why is it important?' },
      max_attempts: 2,
    })
    const running = makeSnapshot('ready', {
      nodes: [root, branch, branchTwo],
      activeJob,
      lastJob: activeJob,
    })
    const updatedBranch = {
      ...branch,
      explanation: 'Updated explanation for **light reactions**.',
      key_points: ['Updated point'],
      explored_at: '2026-12-25T00:06:00Z',
    }
    const newChild = makeNode('node-new', 'Photosystem II', 2, 'node-1', {
      hook: 'A new child branch.',
    })
    const doneJob = makeJob({
      id: 'job-expand',
      type: 'expand_node',
      status: 'done',
      payload: { node_id: 'node-1', question: 'Why is it important?' },
      result: { node_id: 'node-1', children_added: 1 },
      max_attempts: 2,
    })
    const done = makeSnapshot('ready', {
      nodes: [root, updatedBranch, branchTwo, newChild],
      activeJob: null,
      lastJob: doneJob,
    })
    vi.mocked(getWorkspace)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(running)
      .mockResolvedValue(done)
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-expand' })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const input = screen.getByPlaceholderText('Ask about Light Reactions…')
    await user.type(input, 'Why is it important?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))

    await waitFor(() =>
      expect(expandNode).toHaveBeenCalledWith(
        'ws-1',
        'node-1',
        'Why is it important?',
      ),
    )
    expect(await screen.findByText('Researching this branch…')).toBeInTheDocument()
    expect(input).toBeDisabled()

    const newChildNode = await screen.findByTestId(
      'mindmap-node-node-new',
      {},
      { timeout: 5000 },
    )
    await waitFor(() =>
      expect(newChildNode).toHaveClass('new-node-highlight'),
    )
    const panel = screen.getByTestId('guide-panel')
    await waitFor(() =>
      expect(panel).toHaveTextContent(
        'Updated explanation for light reactions.',
      ),
    )
    expect(panel).toHaveTextContent('Light Reactions')
    expect(panel).toHaveTextContent('Updated point')
    expect(screen.getByTestId('explore-progress')).toHaveTextContent(
      '1 / 4 explored',
    )
  })

  it('shows an expansion error with a retry button', async () => {
    const user = userEvent.setup()
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
    })
    const failedJob = makeJob({
      id: 'job-failed',
      type: 'expand_node',
      status: 'failed',
      payload: { node_id: 'node-1', question: 'Why did it fail?' },
      error_message: 'Builder exploded',
      attempts: 2,
      max_attempts: 2,
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        nodes: [root, branch],
        lastJob: failedJob,
      }),
    )
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-retry' })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('guide-panel')
    expect(panel).toHaveTextContent('Builder exploded')
    await user.click(within(panel).getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(expandNode).toHaveBeenCalledWith(
        'ws-1',
        'node-1',
        'Why did it fail?',
      ),
    )
  })

  it('prefills the follow-up input from a suggested question', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('guide-panel')
    await user.click(
      within(panel).getByRole('button', {
        name: 'What happens in photosystem II?',
      }),
    )
    expect(screen.getByPlaceholderText('Ask about Light Reactions…')).toHaveValue(
      'What happens in photosystem II?',
    )
  })

  it('explores a branch from the guide panel button', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-expand' })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    await user.click(
      screen.getByRole('button', { name: 'Explore this branch' }),
    )
    await waitFor(() =>
      expect(expandNode).toHaveBeenCalledWith('ws-1', 'node-1', undefined),
    )
  })

  it('explores a branch from the node Explore button', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-expand' })
    renderPage()

    const branch = await screen.findByTestId('mindmap-node-node-1')
    fireEvent.click(within(branch).getByText('Explore'))
    await waitFor(() =>
      expect(expandNode).toHaveBeenCalledWith('ws-1', 'node-1', undefined),
    )
  })

  it('shows deepest level reached and still allows follow-ups at depth five', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const deep = makeNode('node-deep', 'Deep Branch', 5, 'node-root', {
      hook: 'At the deepest level.',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, deep] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-deep'))
    const panel = screen.getByTestId('guide-panel')
    expect(panel).toHaveTextContent('Deepest level reached')
    expect(screen.getByPlaceholderText('Ask about Deep Branch…')).not.toBeDisabled()
  })

  it('restores the same map after reload', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    const first = renderPage()
    expect(await screen.findByTestId('mindmap-node-node-1')).toBeInTheDocument()
    first.unmount()

    renderPage()
    expect(await screen.findByTestId('mindmap-node-node-1')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toBeInTheDocument()
    expect(screen.getByText('0 / 3 explored')).toBeInTheDocument()
  })

  it('shows an error state and retries the workspace', async () => {
    const user = userEvent.setup()
    const errorSnapshot = makeSnapshot('error')
    errorSnapshot.workspace.error_message = 'Sarvam upload failed'
    vi.mocked(getWorkspace)
      .mockResolvedValueOnce(errorSnapshot)
      .mockResolvedValue(makeSnapshot('queued'))
    vi.mocked(retryWorkspace).mockResolvedValue({ job_id: 'job-2' })
    renderPage()

    expect(await screen.findByText('Sarvam upload failed')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(retryWorkspace).toHaveBeenCalledWith('ws-1'),
    )
    expect(await screen.findByText('Queued')).toBeInTheDocument()
  })

  it('shows an empty state when a ready workspace has no nodes', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { withMap: false }),
    )
    renderPage()

    expect(await screen.findByText('No map nodes yet')).toBeInTheDocument()
  })
})
