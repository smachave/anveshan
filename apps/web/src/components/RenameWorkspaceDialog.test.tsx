import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateWorkspace } from '../api/client'
import type { Workspace } from '../types'
import RenameWorkspaceDialog from './RenameWorkspaceDialog'

vi.mock('../api/client', () => ({
  updateWorkspace: vi.fn(),
}))

const workspace = {
  id: 'ws-1',
  title: 'Photosynthesis',
}

function makeUpdatedWorkspace(title: string): Workspace {
  return {
    id: 'ws-1',
    user_id: 'user-1',
    title,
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
    updated_at: '2026-12-26T00:00:00Z',
    node_count: 5,
  }
}

describe('RenameWorkspaceDialog', () => {
  beforeEach(() => {
    vi.mocked(updateWorkspace).mockReset()
  })

  it('prefills the current title and closes without saving when cancelled', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={onClose}
        onRenamed={vi.fn()}
      />,
    )

    const input = screen.getByLabelText('Workspace name')
    expect(input).toHaveValue('Photosynthesis')

    await user.clear(input)
    await user.type(input, 'A different name')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(updateWorkspace).not.toHaveBeenCalled()
  })

  it('saves the trimmed title and notifies the parent', async () => {
    const user = userEvent.setup()
    const updated = makeUpdatedWorkspace('Cellular Biology')
    vi.mocked(updateWorkspace).mockResolvedValue(updated)
    const onRenamed = vi.fn()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onRenamed={onRenamed}
      />,
    )

    const input = screen.getByLabelText('Workspace name')
    await user.clear(input)
    await user.type(input, '  Cellular Biology  ')
    await user.click(screen.getByRole('button', { name: 'Save name' }))

    await waitFor(() =>
      expect(updateWorkspace).toHaveBeenCalledWith('ws-1', {
        title: 'Cellular Biology',
      }),
    )
    expect(onRenamed).toHaveBeenCalledWith(updated)
  })

  it('rejects an empty name without calling the API', async () => {
    const user = userEvent.setup()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onRenamed={vi.fn()}
      />,
    )

    const input = screen.getByLabelText('Workspace name')
    await user.clear(input)
    await user.type(input, '   ')
    await user.click(screen.getByRole('button', { name: 'Save name' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Workspace name cannot be empty.',
    )
    expect(updateWorkspace).not.toHaveBeenCalled()
  })

  it('shows the API error and stays open when renaming fails', async () => {
    const user = userEvent.setup()
    vi.mocked(updateWorkspace).mockRejectedValue(
      new Error('Could not update workspace.'),
    )
    const onRenamed = vi.fn()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onRenamed={onRenamed}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save name' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not update workspace.',
    )
    expect(onRenamed).not.toHaveBeenCalled()
    expect(screen.getByTestId('rename-workspace-dialog')).toBeInTheDocument()
  })

  it('disables the controls while saving', async () => {
    const user = userEvent.setup()
    let resolveUpdate: (workspace: Workspace) => void = () => {}
    vi.mocked(updateWorkspace).mockImplementation(
      () =>
        new Promise<Workspace>((resolve) => {
          resolveUpdate = resolve
        }),
    )
    const onRenamed = vi.fn()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onRenamed={onRenamed}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save name' }))

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByLabelText('Workspace name')).toBeDisabled()

    resolveUpdate(makeUpdatedWorkspace('Photosynthesis'))
    await waitFor(() => expect(onRenamed).toHaveBeenCalled())
  })

  it('closes on Escape when not saving', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <RenameWorkspaceDialog
        workspace={workspace}
        onClose={onClose}
        onRenamed={vi.fn()}
      />,
    )

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
