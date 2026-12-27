import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteWorkspace } from '../api/client'
import DeleteWorkspaceDialog from './DeleteWorkspaceDialog'

vi.mock('../api/client', () => ({
  deleteWorkspace: vi.fn(),
}))

const workspace = { id: 'ws-1', title: 'Photosynthesis' }

describe('DeleteWorkspaceDialog', () => {
  beforeEach(() => {
    vi.mocked(deleteWorkspace).mockReset()
  })

  it('closes without deleting when cancelled', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <DeleteWorkspaceDialog
        workspace={workspace}
        onClose={onClose}
        onDeleted={vi.fn()}
      />,
    )

    expect(screen.getByRole('dialog')).toHaveTextContent('Photosynthesis')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(deleteWorkspace).not.toHaveBeenCalled()
  })

  it('deletes the workspace and notifies the parent', async () => {
    const user = userEvent.setup()
    vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
    const onDeleted = vi.fn()
    render(
      <DeleteWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onDeleted={onDeleted}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))

    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('ws-1'))
    expect(deleteWorkspace).toHaveBeenCalledWith('ws-1')
  })

  it('shows the API error and stays open when deletion fails', async () => {
    const user = userEvent.setup()
    vi.mocked(deleteWorkspace).mockRejectedValue(
      new Error('An active job is already running for this workspace (job-1)'),
    )
    const onDeleted = vi.fn()
    render(
      <DeleteWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onDeleted={onDeleted}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An active job is already running for this workspace (job-1)',
    )
    expect(onDeleted).not.toHaveBeenCalled()
    expect(screen.getByTestId('delete-workspace-dialog')).toBeInTheDocument()
  })

  it('disables the controls while deletion is in progress', async () => {
    const user = userEvent.setup()
    let resolveDelete: () => void = () => {}
    vi.mocked(deleteWorkspace).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve
        }),
    )
    const onDeleted = vi.fn()
    render(
      <DeleteWorkspaceDialog
        workspace={workspace}
        onClose={vi.fn()}
        onDeleted={onDeleted}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))

    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    resolveDelete()
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('ws-1'))
  })
})
