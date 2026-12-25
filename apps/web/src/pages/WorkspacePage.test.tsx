import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getWorkspace } from '../api/client'
import type { WorkspaceSnapshot } from '../types'
import WorkspacePage from './WorkspacePage'

vi.mock('../api/client', () => ({
  getWorkspace: vi.fn(),
}))

function makeSnapshot(status: WorkspaceSnapshot['workspace']['status']): WorkspaceSnapshot {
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
      graph_version: 0,
      error_message: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
    documents: [],
    nodes: [],
    messages: [],
    active_job:
      status === 'provisioning'
        ? {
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
          }
        : null,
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
  })

  it('shows provisioning status and progress message', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('provisioning'))
    renderPage()

    expect(await screen.findByTestId('workspace-status')).toHaveTextContent(
      'provisioning',
    )
    expect(screen.getByText(/Provisioning — creating the knowledge base/i)).toBeInTheDocument()
    expect(screen.getByText(/Active job: bootstrap_workspace/i)).toBeInTheDocument()
  })

  it('shows provisioned IDs and status', async () => {
    vi.mocked(getWorkspace).mockResolvedValue(makeSnapshot('provisioned'))
    renderPage()

    expect(await screen.findByTestId('workspace-status')).toHaveTextContent(
      'provisioned',
    )
    expect(screen.getByText(/agent-1/)).toBeInTheDocument()
    expect(screen.getByText(/agent-2/)).toBeInTheDocument()
  })

  it('shows error guidance when provisioning fails', async () => {
    const snapshot = makeSnapshot('error')
    snapshot.workspace.error_message = 'Sarvam upload failed'
    vi.mocked(getWorkspace).mockResolvedValue(snapshot)
    renderPage()

    expect(await screen.findByText('Sarvam upload failed')).toBeInTheDocument()
    expect(screen.getByText(/Check your Sarvam configuration/i)).toBeInTheDocument()
  })
})
