import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteWorkspace,
  listWorkspaces,
  updateWorkspace,
} from '../api/client'
import type { Workspace } from '../types'
import LibraryPage from './LibraryPage'

vi.mock('../api/client', () => ({
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}))

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-1',
    user_id: 'user-1',
    title: 'Photosynthesis',
    description: 'Teach me photosynthesis',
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
    node_count: 5,
    ...overrides,
  }
}

function renderLibrary() {
  return render(
    <MemoryRouter>
      <LibraryPage />
    </MemoryRouter>,
  )
}

describe('LibraryPage', () => {
  beforeEach(() => {
    vi.mocked(listWorkspaces).mockReset()
    vi.mocked(updateWorkspace).mockReset()
    vi.mocked(deleteWorkspace).mockReset()
  })

  it('renders the getting started guide and empty state', async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([])
    renderLibrary()

    expect(
      screen.getByRole('heading', { name: 'How Anveshan works' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Start with something to learn'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Explore one branch at a time'),
    ).toBeInTheDocument()
    expect(screen.getByText('Ask deeper questions')).toBeInTheDocument()

    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'New workspace' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Create a workspace' }),
    ).toBeInTheDocument()
  })

  it('lists workspaces returned by the API', async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([makeWorkspace()])
    renderLibrary()

    expect(
      await screen.findByRole('heading', { name: 'Photosynthesis' }),
    ).toBeInTheDocument()
    expect(screen.getByText('ready')).toBeInTheDocument()
    expect(screen.getByText('5 nodes')).toBeInTheDocument()
    expect(screen.getByText(/Updated/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Rename Photosynthesis' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Delete Photosynthesis' }),
    ).toBeInTheDocument()
  })

  it('filters workspaces by title and description and can clear the search', async () => {
    const user = userEvent.setup()
    vi.mocked(listWorkspaces).mockResolvedValue([
      makeWorkspace(),
      makeWorkspace({
        id: 'ws-2',
        title: 'Cell Biology',
        description: 'Organelles and membranes',
        mode: 'document',
        node_count: 3,
      }),
    ])
    renderLibrary()

    const search = await screen.findByTestId('workspace-search')
    expect(screen.getByText('Photosynthesis')).toBeInTheDocument()
    expect(screen.getByText('Cell Biology')).toBeInTheDocument()

    await user.type(search, 'organelles')
    expect(screen.queryByText('Photosynthesis')).not.toBeInTheDocument()
    expect(screen.getByText('Cell Biology')).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, 'photosynthesis')
    expect(screen.getByText('Photosynthesis')).toBeInTheDocument()
    expect(screen.queryByText('Cell Biology')).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, 'astronomy')
    expect(
      screen.getByText('No workspaces match “astronomy”'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByText('Photosynthesis')).toBeInTheDocument()
    expect(screen.getByText('Cell Biology')).toBeInTheDocument()
  })

  it('renames a workspace from the card action', async () => {
    const user = userEvent.setup()
    const workspace = makeWorkspace()
    vi.mocked(listWorkspaces).mockResolvedValue([workspace])
    vi.mocked(updateWorkspace).mockResolvedValue({
      ...workspace,
      title: 'Cellular Biology',
      updated_at: '2026-12-26T00:00:00Z',
    })
    renderLibrary()

    await user.click(
      await screen.findByRole('button', { name: 'Rename Photosynthesis' }),
    )
    const dialog = await screen.findByTestId('rename-workspace-dialog')
    const input = within(dialog).getByLabelText('Workspace name')
    expect(input).toHaveValue('Photosynthesis')

    await user.clear(input)
    await user.type(input, '  Cellular Biology  ')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))

    await waitFor(() =>
      expect(updateWorkspace).toHaveBeenCalledWith('ws-1', {
        title: 'Cellular Biology',
      }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Cellular Biology' }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('rename-workspace-dialog')).not.toBeInTheDocument()
  })

  it('deletes a workspace after confirmation and shows the empty state', async () => {
    const user = userEvent.setup()
    vi.mocked(listWorkspaces).mockResolvedValue([makeWorkspace()])
    vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
    renderLibrary()

    await user.click(
      await screen.findByRole('button', { name: 'Delete Photosynthesis' }),
    )
    const dialog = await screen.findByTestId('delete-workspace-dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete workspace' }),
    )

    await waitFor(() => expect(deleteWorkspace).toHaveBeenCalledWith('ws-1'))
    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument()
    expect(screen.queryByText('Photosynthesis')).not.toBeInTheDocument()
  })
})
