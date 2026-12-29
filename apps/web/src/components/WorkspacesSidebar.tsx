import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useWorkspaceLibrary } from '../hooks/useWorkspaceLibrary'
import type { Workspace } from '../types'
import DeleteWorkspaceDialog from './DeleteWorkspaceDialog'
import NewWorkspaceModal from './NewWorkspaceModal'
import RenameWorkspaceDialog from './RenameWorkspaceDialog'
import WorkspaceCard from './WorkspaceCard'

interface WorkspacesSidebarProps {
  open: boolean
  activeWorkspaceId?: string
  onClose: () => void
}

export default function WorkspacesSidebar({
  open,
  activeWorkspaceId,
  onClose,
}: WorkspacesSidebarProps) {
  const navigate = useNavigate()
  const {
    workspaces,
    filteredWorkspaces,
    loading,
    error,
    search,
    setSearch,
    reload,
    applyWorkspaceUpdate,
    removeWorkspace,
  } = useWorkspaceLibrary(open)
  const [modalOpen, setModalOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<Workspace | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Workspace | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) {
    return null
  }

  return (
    <>
      <div
        className="absolute inset-0 z-20 bg-stone-900/20"
        role="presentation"
        onClick={onClose}
      />
      <aside
        aria-label="Your library"
        className="absolute inset-y-0 left-0 z-30 flex w-80 max-w-[85vw] flex-col border-r border-stone-200 bg-white shadow-xl"
      >
        <header className="shrink-0 border-b border-stone-200 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/"
              onClick={onClose}
              className="inline-flex items-center gap-2 text-sm font-semibold text-moss"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-leaf text-sm">
                अ
              </span>
              Anveshan
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close workspaces"
              className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
            >
              ×
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <h1 className="text-sm font-semibold text-ink">Your library</h1>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="rounded-lg bg-moss px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-green-900"
            >
              New workspace
            </button>
          </div>
          <input
            type="search"
            aria-label="Search workspaces"
            data-testid="workspace-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search workspaces…"
            className="mt-3 w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm text-ink placeholder:text-stone-400 focus:border-moss focus:outline-none focus:ring-1 focus:ring-moss"
          />
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          {loading && (
            <p className="mt-3 px-1 text-sm text-stone-500" role="status">
              Loading workspaces…
            </p>
          )}

          {error && !loading && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void reload()}
                className="mt-2 font-semibold underline"
              >
                Try again
              </button>
            </div>
          )}

          {!loading && !error && workspaces.length === 0 && (
            <div className="mt-3 rounded-2xl border border-dashed border-stone-300 bg-stone-50 px-4 py-8 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-leaf text-lg text-moss">
                ✦
              </div>
              <h2 className="mt-3 text-sm font-semibold text-ink">
                No workspaces yet
              </h2>
              <p className="mt-1.5 text-xs leading-5 text-stone-600">
                Create your first workspace from a document, a concept, or both.
              </p>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="mt-3 rounded-lg bg-moss px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-green-900"
              >
                Create a workspace
              </button>
            </div>
          )}

          {!loading && !error && workspaces.length > 0 && filteredWorkspaces.length === 0 && (
            <p className="mt-3 px-1 text-sm text-stone-500">
              No workspaces match your search.
            </p>
          )}

          {!loading && !error && filteredWorkspaces.length > 0 && (
            <ul className="space-y-2.5">
              {filteredWorkspaces.map((workspace) => (
                <li key={workspace.id}>
                  <WorkspaceCard
                    workspace={workspace}
                    variant="compact"
                    active={workspace.id === activeWorkspaceId}
                    onNavigate={onClose}
                    onRename={setRenameTarget}
                    onDelete={setDeleteTarget}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      <NewWorkspaceModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(workspaceId) => {
          setModalOpen(false)
          onClose()
          navigate(`/workspaces/${workspaceId}`)
        }}
      />
      <RenameWorkspaceDialog
        workspace={renameTarget}
        onClose={() => setRenameTarget(null)}
        onRenamed={(updated) => {
          applyWorkspaceUpdate(updated)
          setRenameTarget(null)
        }}
      />
      <DeleteWorkspaceDialog
        workspace={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(workspaceId) => {
          removeWorkspace(workspaceId)
          setDeleteTarget(null)
        }}
      />
    </>
  )
}
