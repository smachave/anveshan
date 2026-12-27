import { useEffect, useState } from 'react'
import { deleteWorkspace } from '../api/client'
import type { Workspace } from '../types'

interface DeleteWorkspaceDialogProps {
  workspace: Pick<Workspace, 'id' | 'title'> | null
  onClose: () => void
  onDeleted: (workspaceId: string) => void
}

export default function DeleteWorkspaceDialog({
  workspace,
  onClose,
  onDeleted,
}: DeleteWorkspaceDialogProps) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!workspace) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !deleting) {
        setError(null)
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [workspace, deleting, onClose])

  if (!workspace) {
    return null
  }

  function handleClose() {
    if (deleting) {
      return
    }
    setError(null)
    onClose()
  }

  async function handleDelete() {
    if (!workspace || deleting) {
      return
    }
    setDeleting(true)
    setError(null)
    try {
      await deleteWorkspace(workspace.id)
      setDeleting(false)
      onDeleted(workspace.id)
    } catch (err) {
      setDeleting(false)
      setError(err instanceof Error ? err.message : 'Could not delete workspace.')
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
        aria-labelledby="delete-workspace-title"
        aria-describedby="delete-workspace-description"
        data-testid="delete-workspace-dialog"
        className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="delete-workspace-title"
              className="text-lg font-semibold text-ink"
            >
              Delete workspace?
            </h2>
            <p
              id="delete-workspace-description"
              className="mt-1 text-sm text-stone-600"
            >
              This permanently deletes{' '}
              <span className="font-medium text-ink">“{workspace.title}”</span>{' '}
              and its map, documents, and chat history. This cannot be undone.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={deleting}
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100 disabled:opacity-60"
            aria-label="Close delete workspace dialog"
          >
            ✕
          </button>
        </div>

        {error && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={deleting}
            autoFocus
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deleting}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {deleting ? 'Deleting…' : 'Delete workspace'}
          </button>
        </div>
      </div>
    </div>
  )
}
