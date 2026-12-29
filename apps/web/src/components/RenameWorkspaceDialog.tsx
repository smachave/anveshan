import { FormEvent, useEffect, useState } from 'react'
import { updateWorkspace } from '../api/client'
import type { Workspace } from '../types'

const MAX_TITLE_LENGTH = 300

interface RenameWorkspaceDialogProps {
  workspace: Pick<Workspace, 'id' | 'title'> | null
  onClose: () => void
  onRenamed: (workspace: Workspace) => void
}

export default function RenameWorkspaceDialog({
  workspace,
  onClose,
  onRenamed,
}: RenameWorkspaceDialogProps) {
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const workspaceId = workspace?.id

  useEffect(() => {
    if (!workspaceId || !workspace) {
      return
    }
    setTitle(workspace.title)
    setSaving(false)
    setError(null)
    // Reset the form only when a different workspace opens the dialog.
  }, [workspaceId])

  useEffect(() => {
    if (!workspaceId) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) {
        setError(null)
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [workspaceId, saving, onClose])

  if (!workspace) {
    return null
  }

  function handleClose() {
    if (saving) {
      return
    }
    setError(null)
    onClose()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!workspace || saving) {
      return
    }
    const nextTitle = title.trim()
    if (!nextTitle) {
      setError('Workspace name cannot be empty.')
      return
    }
    if (nextTitle.length > MAX_TITLE_LENGTH) {
      setError(`Workspace name must be ${MAX_TITLE_LENGTH} characters or fewer.`)
      return
    }

    setSaving(true)
    setError(null)
    try {
      const updated = await updateWorkspace(workspace.id, { title: nextTitle })
      setSaving(false)
      onRenamed(updated)
    } catch (err) {
      setSaving(false)
      setError(
        err instanceof Error ? err.message : 'Could not rename workspace.',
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
        aria-labelledby="rename-workspace-title"
        aria-describedby="rename-workspace-description"
        data-testid="rename-workspace-dialog"
        className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="rename-workspace-title"
              className="text-lg font-semibold text-ink"
            >
              Rename workspace
            </h2>
            <p
              id="rename-workspace-description"
              className="mt-1 text-sm text-stone-600"
            >
              Choose a name that is easy to recognize in your library.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={saving}
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100 disabled:opacity-60"
            aria-label="Close rename workspace dialog"
          >
            ✕
          </button>
        </div>

        <form className="mt-4" onSubmit={handleSubmit} noValidate>
          <label
            htmlFor="rename-workspace-title-input"
            className="block text-sm font-medium text-stone-700"
          >
            Workspace name
          </label>
          <input
            id="rename-workspace-title-input"
            type="text"
            value={title}
            maxLength={MAX_TITLE_LENGTH}
            disabled={saving}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
            className="mt-1.5 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm text-ink shadow-sm focus:border-moss focus:outline-none focus:ring-2 focus:ring-leaf disabled:bg-stone-50 disabled:text-stone-500"
          />
          <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-stone-500">
            <span>Up to {MAX_TITLE_LENGTH} characters.</span>
            <span>
              {title.length}/{MAX_TITLE_LENGTH}
            </span>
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
              disabled={saving}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save name'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
