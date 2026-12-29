import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addDocument,
  deleteDocument,
  deleteWorkspace,
  expandNode,
  getWorkspace,
  listWorkspaces,
  resolveCitation,
  retryWorkspace,
  speakText,
  streamAsk,
  transcribeAudio,
  updateWorkspace,
} from '../api/client'
import type {
  CitationRecord,
  DocumentRecord,
  JobRecord,
  MessageRecord,
  NodeRecord,
  SourceRecord,
  WorkspaceEventRecord,
  WorkspaceSnapshot,
} from '../types'
import WorkspacePage from './WorkspacePage'

vi.mock('../api/client', () => ({
  getWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
  retryWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  expandNode: vi.fn(),
  addDocument: vi.fn(),
  deleteDocument: vi.fn(),
  streamAsk: vi.fn(),
  resolveCitation: vi.fn(),
  transcribeAudio: vi.fn(),
  speakText: vi.fn(),
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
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
    summary: null,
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

function makeMessage(
  id: string,
  role: string,
  content: string,
  overrides: Partial<MessageRecord> = {},
): MessageRecord {
  return {
    id,
    workspace_id: 'ws-1',
    node_id: null,
    role,
    content,
    citations: [],
    created_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

function makeSnapshot(
  status: WorkspaceSnapshot['workspace']['status'],
  options: {
    withMap?: boolean
    nodes?: NodeRecord[]
    sources?: SourceRecord[]
    documents?: DocumentRecord[]
    messages?: MessageRecord[]
    notices?: WorkspaceEventRecord[]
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
    documents: options.documents ?? [],
    nodes,
    sources,
    messages: options.messages ?? [],
    active_job:
      options.activeJob !== undefined
        ? options.activeJob
        : status === 'provisioning'
          ? makeJob()
          : null,
    last_job: options.lastJob ?? null,
    notices: options.notices ?? [],
    session: null,
  }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/workspaces/ws-1']}>
      <Routes>
        <Route path="/" element={<div>Library</div>} />
        <Route path="/workspaces/:id" element={<WorkspacePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function clickViewToggle(name: 'Focus' | 'Whole map') {
  fireEvent.click(
    within(screen.getByTestId('map-view-toggle')).getByRole('button', { name }),
  )
}

describe('WorkspacePage', () => {
  beforeEach(() => {
    vi.mocked(getWorkspace).mockReset()
    vi.mocked(deleteWorkspace).mockReset()
    vi.mocked(retryWorkspace).mockReset()
    vi.mocked(updateWorkspace).mockReset()
    vi.mocked(expandNode).mockReset()
    vi.mocked(addDocument).mockReset()
    vi.mocked(deleteDocument).mockReset()
    vi.mocked(streamAsk).mockReset()
    vi.mocked(resolveCitation).mockReset()
    vi.mocked(transcribeAudio).mockReset()
    vi.mocked(speakText).mockReset()
    vi.mocked(listWorkspaces).mockReset()
    vi.mocked(listWorkspaces).mockResolvedValue([])
    window.localStorage.clear()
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
    expect(await screen.findByTestId('mindmap-node-node-root')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('mindmap-node-node-1')).getByText(
        'Light Reactions',
      ),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('mindmap-node-node-2')).getByText(
        'Calvin Cycle',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('0 / 3 explored')).toBeInTheDocument()
  })

  it('selects a branch without moving the camera and drills down from Focus', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      sort_order: 0,
    })
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root', {
      sort_order: 1,
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling, child] }),
    )
    renderPage()

    expect(await screen.findByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'overview',
    )
    expect(screen.getByTestId('mindmap-node-node-1')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-child')).toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-parent-button')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))

    // Selection only: the whole map stays in place.
    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Light Reactions')

    clickViewToggle('Focus')

    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-node-node-root')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-node-node-2')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Photosynthesis',
    )
    expect(screen.queryByTestId('mindmap-breadcrumb')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('mindmap-parent-button'))

    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-1')).toBeInTheDocument()
    expect(
      screen.queryByTestId('mindmap-node-node-child'),
    ).not.toBeInTheDocument()
  })

  it('keeps the branch title on its own unclamped row with icon action buttons', async () => {
    const longTitle =
      'A very long branch title that wraps fully across the selected branch panel'
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', longTitle, 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('branch-panel')
    const meta = within(panel).getByTestId('branch-header-meta')
    expect(within(meta).getByText('Selected branch')).toBeInTheDocument()
    expect(within(meta).getByText('Explored')).toBeInTheDocument()
    expect(within(meta).getByText('Go deeper')).toBeInTheDocument()
    expect(
      within(meta).getByRole('button', { name: 'Close branch panel' }),
    ).toBeInTheDocument()

    const title = within(panel).getByRole('heading', {
      level: 2,
      name: longTitle,
    })
    expect(meta).not.toContainElement(title)
    expect(title).not.toHaveClass('line-clamp-2')
    expect(title).not.toHaveClass('truncate')
    expect(title).toHaveClass('break-words')
    expect(
      within(panel).queryByTestId('branch-focus-button'),
    ).not.toBeInTheDocument()
    const listen = within(panel).getByRole('button', { name: 'Listen' })
    expect(listen.querySelector('svg')).not.toBeNull()
  })

  it('opens on the whole map and drills into a non-leaf node from Focus', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling, child] }),
    )
    renderPage()

    expect(await screen.findByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'overview',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))

    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'overview',
    )

    clickViewToggle('Focus')

    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Photosynthesis',
    )
    expect(screen.queryByTestId('mindmap-node-node-root')).not.toBeInTheDocument()
  })

  it('keeps a leaf selected inside its parent focus view from the whole map', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-child'))
    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    clickViewToggle('Focus')

    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Photosynthesis',
    )
    expect(screen.queryByTestId('mindmap-leaf-status')).not.toBeInTheDocument()
  })

  it('keeps a leaf inside its parent focus view instead of isolating it', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    clickViewToggle('Focus')

    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByTestId('mindmap-leaf-status')).not.toBeInTheDocument()
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Light Reactions')
  })

  it('shows a leaf state only when the root has no children', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root] }),
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Focus' }))

    expect(await screen.findByTestId('mindmap-leaf-status')).toHaveTextContent(
      'No branches yet',
    )
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )
  })

  it('updates the branch panel when a node is selected', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
      suggested_questions: ['Why is photosynthesis important?'],
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      suggested_questions: ['What happens in photosystem II?'],
    })
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root', {
      hook: 'Turning carbon dioxide into sugar.',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling, child] }),
    )
    renderPage()

    const branchNode = await screen.findByTestId('mindmap-node-node-1')
    fireEvent.click(branchNode)

    const panel = screen.getByTestId('branch-panel')
    expect(panel).toHaveTextContent('Light Reactions')
    expect(panel).toHaveTextContent('Capturing sunlight in the thylakoid.')
    expect(panel).toHaveTextContent('What happens in photosystem II?')
    expect(panel).toHaveTextContent(
      'Explanation and key points will appear here after you explore this branch.',
    )
    expect(within(panel).queryByTestId('branch-sources')).not.toBeInTheDocument()
    expect(panel).not.toHaveTextContent('biology-notes.pdf')

    clickViewToggle('Focus')
    fireEvent.click(screen.getByTestId('mindmap-parent-button'))
    expect(panel).toHaveTextContent('How plants turn sunlight into food.')
    expect(panel).toHaveTextContent('Why is photosynthesis important?')
    expect(within(panel).queryByTestId('branch-sources')).not.toBeInTheDocument()
  })

  it('scrolls the branch pane to the top when switching branches', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      explanation: 'A long explanation.',
      explored_at: '2026-12-25T00:05:00Z',
    })
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root', {
      hook: 'Turning carbon dioxide into sugar.',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const scroll = screen.getByTestId('branch-content-scroll')
    scroll.scrollTop = 240

    fireEvent.click(screen.getByTestId('mindmap-node-node-2'))
    expect(scroll.scrollTop).toBe(0)

    scroll.scrollTop = 180
    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))
    expect(scroll.scrollTop).toBe(0)
  })

  it('renders LaTeX in node cards and branch content', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Energy $E=mc^2$', 1, 'node-root', {
      hook: 'Mass-energy equivalence.',
      summary: 'The relation $E=mc^2$ links mass and energy.',
      explanation: 'Einstein wrote $$E=mc^2$$ in 1905.',
      key_points: ['$c$ is the speed of light'],
      explored_at: '2026-12-25T00:05:00Z',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch] }),
    )
    renderPage()

    const node = await screen.findByTestId('mindmap-node-node-1')
    expect(node.querySelector('.katex')).not.toBeNull()

    fireEvent.click(node)
    const panel = screen.getByTestId('branch-panel')
    expect(panel.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(4)
    expect(panel).not.toHaveTextContent('$E=mc^2$')
  })

  it('shows explanation, key points, inline citations, and suggested questions for an explored branch', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      summary: 'Light reactions capture sunlight [cite:source-2].',
      explanation:
        '## Light reactions\n\nThey happen in the **thylakoid** membrane [cite:source-2].',
      key_points: ['Captures sunlight [cite:source-2]', 'Produces ATP'],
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
    const panel = screen.getByTestId('branch-panel')
    expect(panel).toHaveTextContent('Light reactions')
    expect(panel).toHaveTextContent('thylakoid')
    expect(panel).toHaveTextContent('Captures sunlight')
    expect(panel).toHaveTextContent('Produces ATP')
    expect(panel).not.toHaveTextContent('[cite:')
    expect(within(panel).queryByTestId('branch-sources')).not.toBeInTheDocument()
    const sups = within(panel).getAllByTestId('citation-sup-source-2')
    expect(sups.length).toBeGreaterThan(0)
    fireEvent.click(sups[0])
    const popover = await screen.findByTestId('citation-popover')
    expect(popover).toHaveTextContent('biology-notes.pdf')
    expect(popover).toHaveTextContent('Page 4')
    expect(popover).toHaveTextContent(
      'Light reactions occur in the thylakoid membrane.',
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('citation-popover')).not.toBeInTheDocument()
    expect(panel).toHaveTextContent('Explored')
    expect(panel).toHaveTextContent('Go deeper')
    expect(
      within(panel).getByRole('button', {
        name: 'What is the electron transport chain?',
      }),
    ).toBeInTheDocument()
  })

  it('shows the digest summary and key points without expanding, with collapsed disclosures', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      summary: 'Light reactions capture sunlight in the thylakoid.',
      explanation: 'They happen in the **thylakoid** membrane.',
      key_points: ['Captures sunlight', 'Produces ATP'],
      explored_at: '2026-12-25T00:05:00Z',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('branch-panel')
    const summary = within(panel).getByText(
      'Light reactions capture sunlight in the thylakoid.',
    )
    expect(summary.closest('details')).toBeNull()
    const keyPoint = within(panel).getByText('Captures sunlight')
    expect(keyPoint.closest('details')).toBeNull()

    const explanation = within(panel).getByTestId('branch-explanation')
    expect(explanation).not.toHaveAttribute('open')
    expect(explanation).toHaveTextContent('thylakoid')
    fireEvent.click(within(explanation).getByText('Read full explanation'))
    expect(explanation).toHaveAttribute('open')

    expect(within(panel).queryByTestId('branch-sources')).not.toBeInTheDocument()
    expect(within(panel).queryByText(/Sources ·/)).not.toBeInTheDocument()
  })

  it('keeps the current view mode when clicking a node in focus mode', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling] }),
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Focus' }))
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )

    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))

    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Light Reactions')
    expect(
      within(screen.getByTestId('branch-panel')).queryByTestId(
        'branch-focus-button',
      ),
    ).not.toBeInTheDocument()
  })

  it('uses the bottom view toggle to switch maps and recenter the selected branch', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    const siblingChild = makeNode(
      'node-sibling-child',
      'Carbon fixation',
      2,
      'node-2',
    )
    const grandchild = makeNode(
      'node-grandchild',
      'RuBisCO',
      3,
      'node-sibling-child',
    )
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        nodes: [root, branch, sibling, child, siblingChild, grandchild],
      }),
    )
    renderPage()

    const toggle = await screen.findByTestId('map-view-toggle')
    expect(
      within(toggle).getByRole('button', { name: 'Focus' }).querySelector('svg'),
    ).not.toBeNull()
    expect(
      within(toggle)
        .getByRole('button', { name: 'Whole map' })
        .querySelector('svg'),
    ).not.toBeNull()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()

    clickViewToggle('Whole map')
    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    fireEvent.click(screen.getByTestId('mindmap-node-node-2'))
    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Calvin Cycle')

    clickViewToggle('Focus')
    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-2')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-sibling-child')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('mindmap-node-node-sibling-child'))
    expect(screen.getByTestId('mindmap-node-node-2')).toHaveAttribute(
      'data-variant',
      'center',
    )

    clickViewToggle('Focus')
    expect(screen.getByTestId('mindmap-node-node-sibling-child')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-grandchild')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Calvin Cycle',
    )
  })

  it('focuses an explored branch when clicked from the whole map', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    const sibling = makeNode('node-2', 'Calvin Cycle', 1, 'node-root')
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, sibling, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))

    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-node-node-root')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Photosynthesis',
    )
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Light Reactions')
  })

  it('focuses the parent view when clicking an explored leaf from the whole map', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-child'))

    expect(screen.queryByTestId('whole-map-view')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByTestId('mindmap-leaf-status')).not.toBeInTheDocument()
  })

  it('moves focus to an explored child clicked in focus mode', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Focus' }))
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )

    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))

    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('mindmap-parent-button')).toHaveTextContent(
      'Parent: Photosynthesis',
    )
    expect(screen.getByTestId('branch-panel')).toHaveTextContent('Light Reactions')
  })

  it('opens the searchable workspaces sidebar from the top bar', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(listWorkspaces).mockResolvedValue([
      {
        id: 'ws-2',
        user_id: 'user-1',
        title: 'Cell Biology',
        description: 'Teach me cells',
        mode: 'web',
        status: 'ready',
        language_code: 'en-IN',
        tts_speaker: 'aparna_en_edtech',
        kb_id: null,
        builder_agent_id: 'agent-1',
        tutor_agent_id: 'agent-2',
        builder_version: 1,
        tutor_version: 1,
        session_epoch: 1,
        graph_version: 1,
        error_message: null,
        created_at: '2026-12-25T00:00:00Z',
        updated_at: '2026-12-25T00:00:00Z',
        node_count: 4,
      },
    ])
    renderPage()

    await user.click(await screen.findByTestId('sidebar-toggle'))
    expect(await screen.findByTestId('workspace-search')).toBeInTheDocument()
    expect(await screen.findByText('Cell Biology')).toBeInTheDocument()
    expect(listWorkspaces).toHaveBeenCalled()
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
    expect(screen.getByText('Expand with a question')).toBeInTheDocument()
    const input = screen.getByPlaceholderText(
      'Ask a follow-up about Light Reactions…',
    )
    await user.type(input, 'Why is it important?')
    await user.click(screen.getByRole('button', { name: 'Expand' }))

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
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    const panel = screen.getByTestId('branch-panel')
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
    const panel = screen.getByTestId('branch-panel')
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
    const panel = screen.getByTestId('branch-panel')
    await user.click(
      within(panel).getByRole('button', {
        name: 'What happens in photosystem II?',
      }),
    )
    expect(
      screen.getByPlaceholderText('Ask a follow-up about Light Reactions…'),
    ).toHaveValue('What happens in photosystem II?')
  })

  it('explores a branch from the branch panel header button', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-expand' })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('branch-panel')
    const scroll = within(panel).getByTestId('branch-content-scroll')
    expect(
      within(scroll).queryByRole('button', { name: 'Explore this branch' }),
    ).not.toBeInTheDocument()
    const exploreButton = within(panel).getByTestId('branch-explore-button')
    expect(exploreButton.querySelector('svg')).not.toBeNull()
    await user.click(exploreButton)
    await waitFor(() =>
      expect(expandNode).toHaveBeenCalledWith('ws-1', 'node-1', undefined),
    )
  })

  it('hides the header explore button for an explored branch', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch] }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('branch-panel')
    expect(
      within(panel).queryByTestId('branch-explore-button'),
    ).not.toBeInTheDocument()
  })

  it('shows the header explore button as researching while expanding', async () => {
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root')
    const activeJob = makeJob({
      id: 'job-expand',
      type: 'expand_node',
      status: 'running',
      payload: { node_id: 'node-1' },
      max_attempts: 2,
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        nodes: [root, branch],
        activeJob,
        lastJob: activeJob,
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const button = within(screen.getByTestId('branch-panel')).getByTestId(
      'branch-explore-button',
    )
    expect(button).toHaveTextContent('Researching…')
    expect(button).toBeDisabled()
  })

  it('explores a branch from the node Explore button', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(expandNode).mockResolvedValue({ job_id: 'job-expand' })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Focus' }))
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
    const panel = screen.getByTestId('branch-panel')
    expect(panel).toHaveTextContent('Deepest level reached')
    expect(
      screen.getByPlaceholderText('Ask a follow-up about Deep Branch…'),
    ).not.toBeDisabled()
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

  it('streams chat deltas and renders the final message with citations', async () => {
    const user = userEvent.setup()
    const citations: CitationRecord[] = [
      {
        cite_id: 'kb-1',
        kind: 'document',
        title: 'notes.txt',
        location: 'Page 1',
      },
    ]
    const initial = makeSnapshot('ready')
    const updated = makeSnapshot('ready', {
      messages: [
        makeMessage('msg-user', 'user', 'Explain the main argument'),
        makeMessage('msg-assistant', 'assistant', 'Hello world', { citations }),
      ],
    })
    vi.mocked(getWorkspace)
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(updated)
    let capturedHandlers: { onDelta?: (text: string) => void } | undefined
    let resolveAsk:
      | ((value: { message_id: string; citations: CitationRecord[] }) => void)
      | undefined
    vi.mocked(streamAsk).mockImplementation((_workspaceId, _body, handlers) => {
      capturedHandlers = handlers
      return new Promise((resolve) => {
        resolveAsk = resolve
      })
    })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    const input = await screen.findByPlaceholderText('Ask a question…')
    await user.type(input, 'Explain the main argument')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() =>
      expect(streamAsk).toHaveBeenCalledWith(
        'ws-1',
        { message: 'Explain the main argument', node_id: null },
        expect.objectContaining({ onDelta: expect.any(Function) }),
      ),
    )
    expect(input).toBeDisabled()

    act(() => {
      capturedHandlers?.onDelta?.('Hello ')
    })
    expect(screen.getByTestId('chat-streaming-message')).toHaveTextContent(
      'Hello',
    )
    act(() => {
      capturedHandlers?.onDelta?.('world')
    })
    expect(screen.getByTestId('chat-streaming-message')).toHaveTextContent(
      'Hello world',
    )

    await act(async () => {
      resolveAsk?.({ message_id: 'msg-assistant', citations })
    })

    const assistant = await screen.findByTestId('chat-message-msg-assistant')
    expect(assistant).toHaveTextContent('Hello world')
    expect(assistant).toHaveTextContent('notes.txt')
    expect(screen.queryByTestId('chat-streaming-message')).not.toBeInTheDocument()
    expect(input).not.toBeDisabled()
  })

  it('has no Branch/Guide tabs and toggles chat with the Ask button', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    await screen.findByTestId('mindmap-node-node-1')
    expect(
      screen.queryByRole('tab', { name: 'Branch' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Guide' })).not.toBeInTheDocument()
    const drawer = screen.getByTestId('chat-drawer')
    expect(drawer).toHaveAttribute('data-open', 'false')
    await user.click(screen.getByTestId('ask-button'))
    expect(drawer).toHaveAttribute('data-open', 'true')
    expect(screen.getByText('Ask about this map')).toBeInTheDocument()
    expect(screen.getByText('Answers from your sources')).toBeInTheDocument()
    expect(screen.getByTestId('chat-source-scope')).toHaveTextContent('Web')
    await user.click(screen.getByTestId('ask-button'))
    expect(drawer).toHaveAttribute('data-open', 'false')
  })

  it('keeps chat open and updates context when selecting a node', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))
    expect(screen.getByTestId('chat-drawer')).toHaveAttribute(
      'data-open',
      'true',
    )
    expect(screen.getByTestId('chat-context-chip')).toHaveTextContent(
      'Asking about: Light Reactions',
    )
  })

  it('keeps streaming when chat is closed mid-answer', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    let capturedHandlers: { onDelta?: (text: string) => void } | undefined
    let resolveAsk:
      | ((value: { message_id: string; citations: CitationRecord[] }) => void)
      | undefined
    vi.mocked(streamAsk).mockImplementation((_workspaceId, _body, handlers) => {
      capturedHandlers = handlers
      return new Promise((resolve) => {
        resolveAsk = resolve
      })
    })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    const input = screen.getByPlaceholderText('Ask a question…')
    await user.type(input, 'Keep going')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(streamAsk).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: 'Close chat' }))
    expect(screen.getByTestId('chat-drawer')).toHaveAttribute(
      'data-open',
      'false',
    )
    act(() => {
      capturedHandlers?.onDelta?.('Done')
    })
    await act(async () => {
      resolveAsk?.({ message_id: 'msg-late', citations: [] })
    })
    await user.click(screen.getByTestId('ask-button'))
    expect(await screen.findByTestId('chat-message-msg-late')).toHaveTextContent(
      'Done',
    )
  })

  it('sends a starter prompt from the empty chat state', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(streamAsk).mockResolvedValue({
      message_id: 'msg-1',
      citations: [],
    })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    expect(screen.getByTestId('chat-empty-state')).toHaveTextContent(
      'Summarize this map',
    )
    await user.click(screen.getByRole('button', { name: 'Summarize this map' }))
    await waitFor(() =>
      expect(streamAsk).toHaveBeenCalledWith(
        'ws-1',
        { message: 'Summarize this map', node_id: null },
        expect.objectContaining({ onDelta: expect.any(Function) }),
      ),
    )
  })

  it('renders inline superscript citations and opens citation details', async () => {
    const user = userEvent.setup()
    const citations: CitationRecord[] = [
      {
        cite_id: 'kb-1',
        kind: 'document',
        title: 'notes.txt',
        location: 'Page 1',
        quote: 'Plants make food from sunlight.',
      },
      {
        cite_id: 'web-1',
        kind: 'web',
        title: 'Photosynthesis',
        url: 'https://example.com/photosynthesis',
        quote: 'Plants convert light.',
      },
      {
        cite_id: 'kb-2',
        kind: 'document',
        title: 'biology.pdf',
        location: 'Page 4',
        quote: 'Chlorophyll absorbs light.',
      },
    ]
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        messages: [
          makeMessage('msg-user', 'user', 'Explain'),
          makeMessage(
            'msg-assistant',
            'assistant',
            'Plants make food [cite:kb-1] and use light [cite:web-1][cite:kb-2].',
            { citations },
          ),
        ],
      }),
    )
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    const message = await screen.findByTestId('chat-message-msg-assistant')
    expect(message).not.toHaveTextContent('[cite:')
    const sup1 = within(message).getByTestId('citation-sup-kb-1')
    expect(sup1).toHaveTextContent('¹')
    const sup2 = within(message).getByTestId('citation-sup-web-1')
    const sup3 = within(message).getByTestId('citation-sup-kb-2')
    expect(sup2).toHaveTextContent('²')
    expect(sup3).toHaveTextContent('³')
    expect(sup2.closest('sup')).toBe(sup3.closest('sup'))
    expect(sup2.closest('sup')).toHaveTextContent('²,³')

    await user.click(sup1)
    const popover = await screen.findByTestId('citation-popover')
    expect(popover).toHaveTextContent('notes.txt')
    expect(popover).toHaveTextContent('Document')
    expect(popover).toHaveTextContent('Page 1')
    expect(popover).toHaveTextContent('Plants make food from sunlight.')
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('citation-popover')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(sup1)

    await user.click(sup2)
    const webPopover = await screen.findByTestId('citation-popover')
    expect(webPopover).toHaveTextContent('Photosynthesis')
    expect(webPopover).toHaveTextContent('Web')
    expect(
      within(webPopover).getByRole('link', { name: 'Open source' }),
    ).toHaveAttribute('href', 'https://example.com/photosynthesis')
  })

  it('resolves document citation excerpts on demand and caches them', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        messages: [
          makeMessage(
            'msg-assistant',
            'assistant',
            'Answer [cite:kb-1].',
            {
              citations: [
                {
                  cite_id: 'kb-1',
                  kind: 'document',
                  title: 'notes.txt',
                  location: 'Page 1',
                },
              ],
            },
          ),
        ],
      }),
    )
    let resolveExcerpt:
      | ((value: Awaited<ReturnType<typeof resolveCitation>>) => void)
      | undefined
    vi.mocked(resolveCitation).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveExcerpt = resolve
        }),
    )
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    await user.click(screen.getByTestId('citation-sup-kb-1'))
    expect(await screen.findByText('Loading excerpt…')).toBeInTheDocument()
    expect(resolveCitation).toHaveBeenCalledWith(
      'ws-1',
      'msg-assistant',
      'kb-1',
    )

    await act(async () => {
      resolveExcerpt?.({
        cite_id: 'kb-1',
        kind: 'document',
        title: 'notes.txt',
        location: 'Page 1',
        excerpt: 'Verbatim excerpt from the document.',
        excerpt_format: 'text',
        source_url: null,
        render_url: null,
        available: true,
      })
    })
    expect(
      await screen.findByText('Verbatim excerpt from the document.'),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await user.click(screen.getByTestId('citation-sup-kb-1'))
    expect(
      await screen.findByText('Verbatim excerpt from the document.'),
    ).toBeInTheDocument()
    expect(resolveCitation).toHaveBeenCalledTimes(1)
  })

  it('shows an unavailable state for document citation excerpts', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        messages: [
          makeMessage(
            'msg-assistant',
            'assistant',
            'Answer [cite:kb-1].',
            {
              citations: [
                {
                  cite_id: 'kb-1',
                  kind: 'document',
                  title: 'notes.txt',
                  location: 'Page 1',
                },
              ],
            },
          ),
        ],
      }),
    )
    vi.mocked(resolveCitation).mockResolvedValue({
      cite_id: 'kb-1',
      kind: 'document',
      title: 'notes.txt',
      location: 'Page 1',
      excerpt: null,
      excerpt_format: null,
      source_url: null,
      render_url: null,
      available: false,
    })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    await user.click(screen.getByTestId('citation-sup-kb-1'))
    expect(
      await screen.findByText('Excerpt unavailable for this source.'),
    ).toBeInTheDocument()
  })

  it('shows an error and retry for document citation excerpts', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        messages: [
          makeMessage(
            'msg-assistant',
            'assistant',
            'Answer [cite:kb-1].',
            {
              citations: [
                {
                  cite_id: 'kb-1',
                  kind: 'document',
                  title: 'notes.txt',
                  location: 'Page 1',
                },
              ],
            },
          ),
        ],
      }),
    )
    vi.mocked(resolveCitation)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        cite_id: 'kb-1',
        kind: 'document',
        title: 'notes.txt',
        location: 'Page 1',
        excerpt: 'Recovered excerpt.',
        excerpt_format: 'text',
        source_url: null,
        render_url: null,
        available: true,
      })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    await user.click(screen.getByTestId('citation-sup-kb-1'))
    expect(await screen.findByText('Could not load excerpt')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Recovered excerpt.')).toBeInTheDocument()
    expect(resolveCitation).toHaveBeenCalledTimes(2)
  })

  it('shows a collapsed legacy sources disclosure for messages without markers', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        messages: [
          makeMessage('msg-assistant', 'assistant', 'Hello world', {
            citations: [
              {
                cite_id: 'kb-1',
                kind: 'document',
                title: 'notes.txt',
                location: 'Page 1',
                quote: 'A quote.',
              },
            ],
          }),
        ],
      }),
    )
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    const message = await screen.findByTestId('chat-message-msg-assistant')
    expect(
      within(message).queryByTestId('citation-sup-kb-1'),
    ).not.toBeInTheDocument()
    const sources = within(message).getByTestId('legacy-sources')
    expect(sources).not.toHaveAttribute('open')
    expect(sources).toHaveTextContent('Sources (1)')
    await user.click(within(sources).getByText('Sources (1)'))
    expect(sources).toHaveAttribute('open')
    expect(sources).toHaveTextContent('notes.txt')
  })

  it('includes selected node context in chat and lets the user clear it', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(streamAsk).mockResolvedValue({
      message_id: 'msg-1',
      citations: [],
    })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    await user.click(screen.getByTestId('ask-button'))
    const panel = screen.getByTestId('chat-panel')
    expect(within(panel).getByTestId('chat-context-chip')).toHaveTextContent(
      'Asking about: Light Reactions',
    )

    const input = screen.getByPlaceholderText('Ask about Light Reactions…')
    await user.type(input, 'What happens here?')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(streamAsk).toHaveBeenCalledWith(
        'ws-1',
        { message: 'What happens here?', node_id: 'node-1' },
        expect.objectContaining({ onDelta: expect.any(Function) }),
      ),
    )

    await user.click(screen.getByRole('button', { name: 'Clear node context' }))
    expect(screen.queryByTestId('chat-context-chip')).not.toBeInTheDocument()
    expect(screen.getByTestId('whole-map-view')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('shows a dismissible session reset banner while keeping chat history', async () => {
    const user = userEvent.setup()
    const snapshot = makeSnapshot('ready', {
      messages: [
        makeMessage('msg-old', 'assistant', 'Earlier answer'),
      ],
      notices: [
        {
          id: 'evt-restart',
          workspace_id: 'ws-1',
          type: 'session_restarted',
          message:
            'New source added. The chat has been restarted to use it. Your map and chat history are still here.',
          created_at: '2026-12-25T00:10:00Z',
        },
      ],
    })
    vi.mocked(getWorkspace).mockResolvedValue(snapshot)
    renderPage()

    const banner = await screen.findByTestId('session-reset-banner')
    expect(banner).toHaveTextContent(
      'New source added. The chat has been restarted to use it.',
    )
    await user.click(screen.getByTestId('ask-button'))
    expect(screen.getByText('Earlier answer')).toBeInTheDocument()

    await user.click(within(banner).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByTestId('session-reset-banner')).not.toBeInTheDocument()
    expect(screen.getByText('Earlier answer')).toBeInTheDocument()
  })

  it('records voice, transcribes it, and inserts the transcript without sending', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(transcribeAudio).mockResolvedValue({
      transcript: 'What is photosynthesis?',
      language_code: 'en-IN',
    })
    const stopTrack = vi.fn()
    const getUserMedia = vi
      .fn()
      .mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] })
    const originalMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    class FakeMediaRecorder {
      static isTypeSupported = () => true
      state = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      constructor(public stream: unknown) {}
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({
          data: new Blob(['audio'], { type: 'audio/webm' }),
        })
        this.onstop?.()
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    await user.click(await screen.findByRole('button', { name: 'Record voice' }))
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({ audio: true }))
    await user.click(
      await screen.findByRole('button', { name: /Stop recording/ }),
    )

    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled())
    const input = screen.getByPlaceholderText('Ask a question…')
    await waitFor(() => expect(input).toHaveValue('What is photosynthesis?'))
    expect(streamAsk).not.toHaveBeenCalled()
    expect(stopTrack).toHaveBeenCalled()

    vi.unstubAllGlobals()
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    })
  })

  it('shows a clear error when microphone permission is denied', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    const denied = Object.assign(new Error('denied'), {
      name: 'NotAllowedError',
    })
    const getUserMedia = vi.fn().mockRejectedValue(denied)
    const originalMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    vi.stubGlobal('MediaRecorder', class {})
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    await user.click(await screen.findByRole('button', { name: 'Record voice' }))
    expect(
      await screen.findByText(/Microphone permission was denied/i),
    ).toBeInTheDocument()

    vi.unstubAllGlobals()
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    })
  })

  it('plays assistant audio with a speaker button and shows loading state', async () => {
    const user = userEvent.setup()
    const snapshot = makeSnapshot('ready', {
      messages: [
        makeMessage(
          'msg-assistant',
          'assistant',
          'Hello from the tutor [cite:kb-1]',
          {
            citations: [
              {
                cite_id: 'kb-1',
                kind: 'document',
                title: 'notes.txt',
                location: 'Page 1',
                quote: 'Hello from the tutor.',
              },
            ],
          },
        ),
      ],
    })
    vi.mocked(getWorkspace).mockResolvedValue(snapshot)
    let resolveSpeak: ((blob: Blob) => void) | undefined
    vi.mocked(speakText).mockImplementation(
      () =>
        new Promise<Blob>((resolve) => {
          resolveSpeak = resolve
        }),
    )
    const playMock = vi.fn().mockResolvedValue(undefined)
    const pauseMock = vi.fn()
    class FakeAudio {
      src: string
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(src: string) {
        this.src = src
      }
      play = playMock
      pause = pauseMock
    }
    vi.stubGlobal('Audio', FakeAudio)
    const createObjectURL = vi.fn(() => 'blob:audio-1')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    })
    renderPage()

    await user.click(await screen.findByTestId('ask-button'))
    const message = await screen.findByTestId('chat-message-msg-assistant')
    await user.click(within(message).getByRole('button', { name: 'Listen' }))
    await waitFor(() =>
      expect(speakText).toHaveBeenCalledWith({
        text: 'Hello from the tutor',
        language_code: 'en-IN',
        speaker: 'aparna_en_edtech',
        workspace_id: 'ws-1',
      }),
    )
    expect(
      within(message).getByRole('button', { name: 'Loading audio…' }),
    ).toBeDisabled()

    await act(async () => {
      resolveSpeak?.(new Blob(['wav'], { type: 'audio/wav' }))
    })
    await waitFor(() => expect(playMock).toHaveBeenCalled())
    expect(
      within(message).getByRole('button', { name: 'Stop audio' }),
    ).toBeInTheDocument()

    await user.click(within(message).getByRole('button', { name: 'Stop audio' }))
    expect(pauseMock).toHaveBeenCalled()
    expect(
      within(message).getByRole('button', { name: 'Listen' }),
    ).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('reads the branch digest when Listen is clicked', async () => {
    const user = userEvent.setup()
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      summary: 'Light reactions capture sunlight in the thylakoid.',
      key_points: ['Captures sunlight', 'Produces ATP'],
      explanation: 'They happen in the **thylakoid** membrane.',
      explored_at: '2026-12-25T00:05:00Z',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch] }),
    )
    vi.mocked(speakText).mockResolvedValue(
      new Blob(['wav'], { type: 'audio/wav' }),
    )
    class FakeAudio {
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      play = vi.fn().mockResolvedValue(undefined)
      pause = vi.fn()
    }
    vi.stubGlobal('Audio', FakeAudio)
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:digest-audio'),
      configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: vi.fn(),
      configurable: true,
    })
    renderPage()

    fireEvent.click(await screen.findByTestId('mindmap-node-node-1'))
    const panel = screen.getByTestId('branch-panel')
    expect(
      within(within(panel).getByTestId('branch-explanation')).queryByRole(
        'button',
        { name: 'Listen' },
      ),
    ).not.toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Listen' }))
    await waitFor(() =>
      expect(speakText).toHaveBeenCalledWith({
        text: 'Capturing sunlight in the thylakoid. Light reactions capture sunlight in the thylakoid. Captures sunlight. Produces ATP.',
        language_code: 'en-IN',
        speaker: 'aparna_en_edtech',
        workspace_id: 'ws-1',
      }),
    )
    vi.unstubAllGlobals()
  })

  it('updates workspace language and TTS speaker from the header selector', async () => {
    const user = userEvent.setup()
    const snapshot = makeSnapshot('ready')
    vi.mocked(getWorkspace).mockResolvedValue(snapshot)
    vi.mocked(updateWorkspace).mockResolvedValue({
      ...snapshot.workspace,
      language_code: 'hi-IN',
      tts_speaker: 'ishita_hi_edtech',
    })
    renderPage()

    const select = await screen.findByLabelText('Language')
    await user.selectOptions(select, 'hi-IN')
    await waitFor(() =>
      expect(updateWorkspace).toHaveBeenCalledWith('ws-1', {
        language_code: 'hi-IN',
      }),
    )
    await waitFor(() => expect(select).toHaveValue('hi-IN'))
  })

  it('renames the workspace from the header and updates the title', async () => {
    const user = userEvent.setup()
    const snapshot = makeSnapshot('ready')
    vi.mocked(getWorkspace).mockResolvedValue(snapshot)
    vi.mocked(updateWorkspace).mockResolvedValue({
      ...snapshot.workspace,
      title: 'Cell Biology',
    })
    renderPage()

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Photosynthesis',
      }),
    ).toBeInTheDocument()
    await user.click(screen.getByTestId('rename-workspace-button'))
    const dialog = await screen.findByTestId('rename-workspace-dialog')
    const input = within(dialog).getByLabelText('Workspace name')
    expect(input).toHaveValue('Photosynthesis')

    await user.clear(input)
    await user.type(input, 'Cell Biology')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))

    await waitFor(() =>
      expect(updateWorkspace).toHaveBeenCalledWith('ws-1', {
        title: 'Cell Biology',
      }),
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cell Biology' }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('rename-workspace-dialog')).not.toBeInTheDocument()
  })

  it('shows the mobile focus stack and a bottom branch sheet on small screens', async () => {
    const originalMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
      configurable: true,
    })
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    renderPage()

    const sheet = await screen.findByTestId('branch-sheet')
    expect(sheet).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-mobile-stack')).toBeInTheDocument()
    expect(screen.queryByTestId('map-view-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('outline-list')).not.toBeInTheDocument()
    expect(screen.getByTestId('mindmap-node-node-root')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.queryByRole('tab', { name: 'Branch' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Guide' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('ask-button'))
    expect(screen.getByTestId('chat-sheet')).toHaveAttribute('data-open', 'true')

    expect(sheet).toHaveStyle({ height: '50dvh' })
    fireEvent.click(screen.getByRole('button', { name: 'Expand branch panel' }))
    expect(sheet).toHaveStyle({ height: '88dvh' })
    fireEvent.click(screen.getByRole('button', { name: 'Expand branch panel' }))
    expect(sheet).toHaveStyle({ height: '96px' })

    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))
    expect(screen.getByTestId('branch-sheet')).toHaveTextContent('Light Reactions')
    const sheetMeta = within(sheet).getByTestId('branch-header-meta')
    expect(within(sheetMeta).getByText('Selected branch')).toBeInTheDocument()
    expect(
      within(sheetMeta).getByRole('button', { name: 'Collapse branch panel' }),
    ).toBeInTheDocument()
    const sheetTitle = within(sheet).getByRole('heading', {
      level: 2,
      name: 'Light Reactions',
    })
    expect(sheetMeta).not.toContainElement(sheetTitle)
    expect(sheetTitle).not.toHaveClass('truncate')
    expect(sheetTitle).toHaveClass('break-words')
    expect(
      within(sheet).queryByTestId('branch-focus-button'),
    ).not.toBeInTheDocument()
    const sheetScroll = within(sheet).getByTestId('branch-content-scroll')
    expect(
      within(sheetScroll).queryByTestId('branch-explore-button'),
    ).not.toBeInTheDocument()
    expect(within(sheet).getByTestId('branch-explore-button')).toBeInTheDocument()

    Object.defineProperty(window, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
    })
  })

  it('scrolls the mobile focus stack to the top when focus changes', async () => {
    const originalMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
      configurable: true,
    })
    const root = makeNode('node-root', 'Photosynthesis', 0, null, {
      hook: 'How plants turn sunlight into food.',
    })
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      hook: 'Capturing sunlight in the thylakoid.',
      explored_at: '2026-12-25T00:05:00Z',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1', {
      hook: 'The first photosystem.',
    })
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    const stack = await screen.findByTestId('mindmap-mobile-stack')
    stack.scrollTop = 200
    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))
    await waitFor(() => expect(stack.scrollTop).toBe(0))

    Object.defineProperty(window, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
    })
  })

  it('drills into an explored child clicked in the mobile focus stack', async () => {
    const originalMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
      configurable: true,
    })
    const root = makeNode('node-root', 'Photosynthesis', 0, null)
    const branch = makeNode('node-1', 'Light Reactions', 1, 'node-root', {
      explored_at: '2026-12-25T00:05:00Z',
    })
    const child = makeNode('node-child', 'Photosystem II', 2, 'node-1')
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', { nodes: [root, branch, child] }),
    )
    renderPage()

    await screen.findByTestId('mindmap-mobile-stack')
    fireEvent.click(screen.getByTestId('mindmap-node-node-1'))

    expect(screen.getByTestId('mindmap-node-node-1')).toHaveAttribute(
      'data-variant',
      'center',
    )
    expect(screen.getByTestId('mindmap-node-node-child')).toHaveAttribute(
      'data-variant',
      'child',
    )
    expect(screen.getByTestId('branch-sheet')).toHaveTextContent('Light Reactions')

    Object.defineProperty(window, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
    })
  })

  it('opens the sources modal from the top bar and uploads a document', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(addDocument).mockResolvedValue({
      job_id: 'job-add',
      session_will_restart: true,
    })
    renderPage()

    await user.click(await screen.findByTestId('sources-button'))
    const dialog = await screen.findByTestId('sources-modal')
    expect(screen.queryByRole('button', { name: 'Add source' })).toBeNull()
    expect(screen.queryByTestId('workspace-menu')).toBeNull()
    const file = new File(['Extra notes'], 'extra.txt', { type: 'text/plain' })
    await user.upload(
      within(dialog).getByLabelText('Choose a document'),
      file,
    )
    expect(within(dialog).getByText('extra.txt')).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole('button', { name: 'Upload source' }),
    )
    await waitFor(() =>
      expect(addDocument).toHaveBeenCalledWith('ws-1', expect.any(File)),
    )
    expect(await screen.findByTestId('sources-modal')).toBeInTheDocument()
  })

  it('deletes the workspace and returns to the library', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('ready'))
    vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
    renderPage()

    await user.click(await screen.findByTestId('delete-workspace-button'))
    const dialog = await screen.findByTestId('delete-workspace-dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete workspace' }),
    )

    await waitFor(() => expect(deleteWorkspace).toHaveBeenCalledWith('ws-1'))
    expect(await screen.findByText('Library')).toBeInTheDocument()
  })

  it('disables delete while a job is active', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('provisioning'))
    renderPage()

    expect(await screen.findByTestId('delete-workspace-button')).toBeDisabled()
  })

  it('shows the source count and opens documents and notices in the sources modal', async () => {
    const user = userEvent.setup()
    vi.mocked(getWorkspace).mockResolvedValue(
      makeSnapshot('ready', {
        documents: [
          {
            id: 'doc-1',
            workspace_id: 'ws-1',
            filename: 'biology-notes.pdf',
            mime_type: 'application/pdf',
            size_bytes: 1024,
            sha256: 'abc',
            storage_key: 'key',
            sarvam_file_id: null,
            status: 'ready',
            parsed_outline: null,
            error_message: null,
            created_at: '2026-12-25T00:00:00Z',
            updated_at: '2026-12-25T00:00:00Z',
          },
        ],
        notices: [
          {
            id: 'evt-1',
            workspace_id: 'ws-1',
            type: 'add_document_failed',
            message: 'Could not parse the last document.',
            created_at: '2026-12-25T00:00:00Z',
          },
        ],
      }),
    )
    renderPage()

    const sourcesButton = await screen.findByTestId('sources-button')
    expect(sourcesButton).toHaveTextContent('Sources1')
    await user.click(sourcesButton)
    const dialog = await screen.findByTestId('sources-modal')
    expect(within(dialog).getByText('Documents (1)')).toBeInTheDocument()
    expect(within(dialog).getByText('biology-notes.pdf')).toBeInTheDocument()
    expect(
      within(dialog).getByText('Could not parse the last document.'),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('sources-modal')).not.toBeInTheDocument()
  })
})
