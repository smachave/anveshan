import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteWorkspace, listWorkspaces } from '../api/client'
import LibraryPage from './LibraryPage'

vi.mock('../api/client', () => ({
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}))

describe('LibraryPage', () => {
  beforeEach(() => {
    vi.mocked(listWorkspaces).mockReset()
    vi.mocked(deleteWorkspace).mockReset()
  })

  it('renders the empty state when there are no workspaces', async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([])
    render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New workspace' })).toBeInTheDocument()
  })

  it('lists workspaces returned by the API', async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([
      {
        id: 'ws-1',
        user_id: 'user-1',
        title: 'Photosynthesis',
        description: 'Teach me photosynthesis',
        mode: 'web',
        status: 'provisioned',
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
      },
    ])
    render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Photosynthesis')).toBeInTheDocument()
    expect(screen.getByText('provisioned')).toBeInTheDocument()
    expect(screen.getByText('5 nodes')).toBeInTheDocument()
    expect(screen.getByText(/Updated/)).toBeInTheDocument()
  })

  it('filters workspaces by title and description', async () => {
    const user = userEvent.setup()
    vi.mocked(listWorkspaces).mockResolvedValue([
      {
        id: 'ws-1',
        user_id: 'user-1',
        title: 'Photosynthesis',
        description: 'How plants make food',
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
      },
      {
        id: 'ws-2',
        user_id: 'user-1',
        title: 'Cell Biology',
        description: 'Organelles and membranes',
        mode: 'document',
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
        node_count: 3,
      },
    ])
    render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    )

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
  })

  it('deletes a workspace after confirmation and shows the empty state', async () => {
    const user = userEvent.setup()
    vi.mocked(listWorkspaces).mockResolvedValue([
      {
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
      },
    ])
    vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
    render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    )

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
