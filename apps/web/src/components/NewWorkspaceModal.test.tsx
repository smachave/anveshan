import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkspace } from '../api/client'
import NewWorkspaceModal from './NewWorkspaceModal'

vi.mock('../api/client', () => ({
  createWorkspace: vi.fn(),
}))

describe('NewWorkspaceModal', () => {
  beforeEach(() => {
    vi.mocked(createWorkspace).mockReset()
  })

  it('validates that document mode requires a file', async () => {
    const user = userEvent.setup()
    render(
      <NewWorkspaceModal open onClose={vi.fn()} onCreated={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Please upload a document.')
    expect(createWorkspace).not.toHaveBeenCalled()
  })

  it('validates that web mode requires a prompt', async () => {
    const user = userEvent.setup()
    render(
      <NewWorkspaceModal open onClose={vi.fn()} onCreated={vi.fn()} />,
    )

    await user.click(screen.getByRole('tab', { name: 'Web' }))
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please enter a concept or prompt.',
    )
    expect(createWorkspace).not.toHaveBeenCalled()
  })

  it('submits a web workspace and navigates via onCreated', async () => {
    const user = userEvent.setup()
    vi.mocked(createWorkspace).mockResolvedValue({
      workspace_id: 'ws-123',
      job_id: 'job-123',
    })
    const onCreated = vi.fn()
    render(<NewWorkspaceModal open onClose={vi.fn()} onCreated={onCreated} />)

    await user.click(screen.getByRole('tab', { name: 'Web' }))
    await user.type(
      screen.getByLabelText(/Concept or prompt/i),
      'Teach me photosynthesis',
    )
    await user.selectOptions(screen.getByLabelText('Language'), 'hi-IN')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ws-123'))
    expect(createWorkspace).toHaveBeenCalledTimes(1)
    const formData = vi.mocked(createWorkspace).mock.calls[0][0] as FormData
    expect(formData.get('mode')).toBe('web')
    expect(formData.get('language_code')).toBe('hi-IN')
    expect(formData.get('prompt')).toBe('Teach me photosynthesis')
    expect(formData.get('file')).toBeNull()
  })

  it('submits a document workspace with a file', async () => {
    const user = userEvent.setup()
    vi.mocked(createWorkspace).mockResolvedValue({
      workspace_id: 'ws-456',
      job_id: 'job-456',
    })
    const onCreated = vi.fn()
    render(<NewWorkspaceModal open onClose={vi.fn()} onCreated={onCreated} />)

    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    await user.upload(screen.getByLabelText('Document'), file)
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ws-456'))
    const formData = vi.mocked(createWorkspace).mock.calls[0][0] as FormData
    expect(formData.get('mode')).toBe('document')
    expect(formData.get('file')).toBeInstanceOf(File)
  })
})
