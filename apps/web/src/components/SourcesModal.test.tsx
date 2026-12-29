import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addDocument, deleteDocument } from '../api/client'
import type {
  DocumentRecord,
  JobRecord,
  WorkspaceEventRecord,
} from '../types'
import SourcesModal from './SourcesModal'

vi.mock('../api/client', () => ({
  addDocument: vi.fn(),
  deleteDocument: vi.fn(),
}))

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'doc-1',
    workspace_id: 'ws-1',
    filename: 'biology-notes.pdf',
    mime_type: 'application/pdf',
    size_bytes: 1024,
    sha256: 'abc',
    storage_key: 'key',
    sarvam_file_id: 'file-1',
    status: 'ready',
    parsed_outline: null,
    error_message: null,
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 'job-1',
    workspace_id: 'ws-1',
    type: 'delete_document',
    status: 'running',
    payload: { document_id: 'doc-1' },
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

function makeNotice(message: string): WorkspaceEventRecord {
  return {
    id: 'evt-1',
    workspace_id: 'ws-1',
    type: 'info',
    message,
    created_at: '2026-12-25T00:00:00Z',
  }
}

interface RenderOptions {
  documents?: DocumentRecord[]
  notices?: WorkspaceEventRecord[]
  activeJob?: JobRecord | null
  workspaceStatus?: 'ready' | 'provisioning'
  onClose?: () => void
  onChanged?: () => void
}

function renderModal(options: RenderOptions = {}) {
  const onClose = options.onClose ?? vi.fn()
  const onChanged = options.onChanged ?? vi.fn()
  render(
    <SourcesModal
      workspaceId="ws-1"
      workspaceStatus={options.workspaceStatus ?? 'ready'}
      documents={options.documents ?? []}
      notices={options.notices ?? []}
      activeJob={options.activeJob ?? null}
      open
      onClose={onClose}
      onChanged={onChanged}
    />,
  )
  return { onClose, onChanged }
}

describe('SourcesModal', () => {
  beforeEach(() => {
    vi.mocked(addDocument).mockReset()
    vi.mocked(deleteDocument).mockReset()
  })

  it('lists documents and notices and closes with Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderModal({
      documents: [makeDocument()],
      notices: [makeNotice('Could not parse the last document.')],
      onClose,
    })

    const dialog = screen.getByTestId('sources-modal')
    expect(within(dialog).getByText('Documents (1)')).toBeInTheDocument()
    expect(within(dialog).getByText('biology-notes.pdf')).toBeInTheDocument()
    expect(within(dialog).getByText('1.0 KB · Ready')).toBeInTheDocument()
    expect(
      within(dialog).getByText('Could not parse the last document.'),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows an empty state when there are no documents', () => {
    renderModal()

    expect(screen.getByText('Documents (0)')).toBeInTheDocument()
    expect(screen.getByText(/No sources yet/)).toBeInTheDocument()
  })

  it('uploads a document, clears the selection, and keeps the modal open', async () => {
    const user = userEvent.setup()
    vi.mocked(addDocument).mockResolvedValue({
      job_id: 'job-add',
      session_will_restart: false,
    })
    const { onChanged } = renderModal()

    const file = new File(['Extra notes'], 'extra.txt', { type: 'text/plain' })
    await user.upload(screen.getByLabelText('Choose a document'), file)
    expect(screen.getByText('extra.txt')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Upload source' }))

    await waitFor(() =>
      expect(addDocument).toHaveBeenCalledWith('ws-1', expect.any(File)),
    )
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('sources-modal')).toBeInTheDocument()
    expect(screen.queryByText('extra.txt')).not.toBeInTheDocument()
  })

  it('asks for confirmation before removing a source', async () => {
    const user = userEvent.setup()
    vi.mocked(deleteDocument).mockResolvedValue({ job_id: 'job-del' })
    const { onChanged } = renderModal({ documents: [makeDocument()] })

    await user.click(
      screen.getByRole('button', { name: 'Remove biology-notes.pdf' }),
    )
    expect(deleteDocument).not.toHaveBeenCalled()
    expect(
      screen.getByText('Remove “biology-notes.pdf” from sources?'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove source' }))

    await waitFor(() =>
      expect(deleteDocument).toHaveBeenCalledWith('ws-1', 'doc-1'),
    )
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/from sources\?/)).not.toBeInTheDocument()
    expect(screen.getByTestId('sources-modal')).toBeInTheDocument()
  })

  it('shows the API error and keeps the document when removal fails', async () => {
    const user = userEvent.setup()
    vi.mocked(deleteDocument).mockRejectedValue(
      new Error('An active job is already running for this workspace (job-1)'),
    )
    const { onChanged } = renderModal({ documents: [makeDocument()] })

    await user.click(
      screen.getByRole('button', { name: 'Remove biology-notes.pdf' }),
    )
    await user.click(screen.getByRole('button', { name: 'Remove source' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An active job is already running for this workspace (job-1)',
    )
    expect(onChanged).not.toHaveBeenCalled()
    expect(
      screen.getByText('Remove “biology-notes.pdf” from sources?'),
    ).toBeInTheDocument()
  })

  it('disables add and remove controls while a job is active', () => {
    renderModal({
      documents: [
        makeDocument(),
        makeDocument({ id: 'doc-2', filename: 'chemistry.pdf' }),
      ],
      activeJob: makeJob(),
    })

    expect(
      screen.getByText(
        'Wait for the current job to finish before adding or removing sources.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Choose a document')).toBeDisabled()
    expect(screen.getByText('Removing…')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Remove chemistry.pdf' }),
    ).toBeDisabled()
  })

  it('disables source changes until the workspace is ready', () => {
    renderModal({ workspaceStatus: 'provisioning' })

    expect(
      screen.getByText('Sources can be managed once the workspace is ready.'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Choose a document')).toBeDisabled()
  })
})
