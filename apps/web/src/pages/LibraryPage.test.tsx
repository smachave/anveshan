import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listWorkspaces } from '../api/client'
import LibraryPage from './LibraryPage'

vi.mock('../api/client', () => ({
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
}))

describe('LibraryPage', () => {
  beforeEach(() => {
    vi.mocked(listWorkspaces).mockReset()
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
})
