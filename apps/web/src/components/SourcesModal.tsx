import { useEffect, useState } from 'react'
import { addDocument, deleteDocument } from '../api/client'
import type {
  DocumentRecord,
  JobRecord,
  WorkspaceEventRecord,
  WorkspaceStatus,
} from '../types'
import SourceDocumentList from './SourceDocumentList'
import SourceUploadSection from './SourceUploadSection'

interface SourcesModalProps {
  workspaceId: string
  workspaceStatus: WorkspaceStatus
  documents: DocumentRecord[]
  notices: WorkspaceEventRecord[]
  activeJob: JobRecord | null
  open: boolean
  onClose: () => void
  onChanged: () => void
}

export default function SourcesModal({
  workspaceId,
  workspaceStatus,
  documents,
  notices,
  activeJob,
  open,
  onClose,
  onChanged,
}: SourcesModalProps) {
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const activeJobDocumentId =
    activeJob && typeof activeJob.payload.document_id === 'string'
      ? activeJob.payload.document_id
      : null
  const deletingDocumentId =
    activeJob?.type === 'delete_document' ? activeJobDocumentId : null
  const canModify =
    workspaceStatus === 'ready' &&
    !activeJob &&
    !uploading &&
    !deletingId
  const lockedReason =
    workspaceStatus !== 'ready'
      ? 'Sources can be managed once the workspace is ready.'
      : activeJob
        ? 'Wait for the current job to finish before adding or removing sources.'
        : null

  useEffect(() => {
    if (!open) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || uploading || deletingId) {
        return
      }
      setFile(null)
      setError(null)
      setConfirmDeleteId(null)
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, uploading, deletingId, onClose])

  if (!open) {
    return null
  }

  function handleClose() {
    if (uploading || deletingId) {
      return
    }
    setFile(null)
    setError(null)
    setConfirmDeleteId(null)
    onClose()
  }

  async function handleUpload() {
    if (!file || !canModify) {
      return
    }
    setUploading(true)
    setError(null)
    try {
      await addDocument(workspaceId, file)
      setFile(null)
      setUploading(false)
      onChanged()
    } catch (err) {
      setUploading(false)
      setError(err instanceof Error ? err.message : 'Could not upload the document.')
    }
  }

  async function handleConfirmDelete(documentId: string) {
    if (!canModify) {
      return
    }
    setDeletingId(documentId)
    setError(null)
    try {
      await deleteDocument(workspaceId, documentId)
      setDeletingId(null)
      setConfirmDeleteId(null)
      onChanged()
    } catch (err) {
      setDeletingId(null)
      setError(
        err instanceof Error ? err.message : 'Could not remove the document.',
      )
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          handleClose()
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sources-title"
        aria-describedby="sources-description"
        data-testid="sources-modal"
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
          <div>
            <h2 id="sources-title" className="text-lg font-semibold text-ink">
              Sources
            </h2>
            <p id="sources-description" className="mt-1 text-sm text-stone-600">
              Add, review, and remove the documents in this workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading || Boolean(deletingId)}
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100 disabled:opacity-60"
            aria-label="Close sources dialog"
          >
            ✕
          </button>
        </div>

        {error && (
          <p
            className="border-b border-red-100 bg-red-50 px-5 py-2 text-sm text-red-700"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <SourceUploadSection
            file={file}
            canModify={canModify}
            lockedReason={lockedReason}
            uploading={uploading}
            onFileChange={setFile}
            onError={setError}
            onUpload={() => void handleUpload()}
          />

          <SourceDocumentList
            documents={documents}
            canModify={canModify}
            deletingId={deletingId}
            deletingDocumentId={deletingDocumentId}
            confirmDeleteId={confirmDeleteId}
            onRequestDelete={(documentId) => {
              setError(null)
              setConfirmDeleteId(documentId)
            }}
            onCancelDelete={() => setConfirmDeleteId(null)}
            onConfirmDelete={(documentId) => void handleConfirmDelete(documentId)}
          />

          {notices.length > 0 && (
            <section className="border-t border-stone-200 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                Notices
              </h3>
              <ul className="mt-2 space-y-2 text-sm text-stone-600">
                {notices.map((notice) => (
                  <li key={notice.id} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-moss" />
                    <span>{notice.message}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
