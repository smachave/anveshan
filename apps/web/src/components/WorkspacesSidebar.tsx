import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listWorkspaces } from '../api/client'
import { MODE_LABELS } from '../constants/languages'
import type { Workspace } from '../types'
import DeleteWorkspaceDialog from './DeleteWorkspaceDialog'
import NewWorkspaceModal from './NewWorkspaceModal'
import StatusBadge from './StatusBadge'

interface WorkspacesSidebarProps {
  mode: 'overlay' | 'page'
  open?: boolean
  activeWorkspaceId?: string
  onClose?: () => void
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export default function WorkspacesSidebar({
  mode,
  open = false,
  activeWorkspaceId,
  onClose,
}: WorkspacesSidebarProps) {
  const navigate = useNavigate()
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Workspace | null>(null)
  const isOpen = mode === 'page' || open

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setWorkspaces(await listWorkspaces())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspaces.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isOpen) {
      return
    }
    void load()
  }, [isOpen, load])

  useEffect(() => {
    if (mode !== 'overlay' || !open) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mode, open, onClose])

  if (mode === 'overlay' && !open) {
    return null
  }

  const query = search.trim().toLowerCase()
  const filtered = query
    ? workspaces.filter(
        (workspace) =>
          workspace.title.toLowerCase().includes(query) ||
          (workspace.description ?? '').toLowerCase().includes(query),
      )
    : workspaces

  const listContent = (
    <>
      {loading && (
        <p className="mt-6 text-sm text-stone-500" role="status">
          Loading workspaces…
        </p>
      )}

      {error && !loading && (
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-2 font-semibold underline"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && workspaces.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-stone-300 bg-white px-5 py-10 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-leaf text-lg text-moss">
            ✦
          </div>
          <h2 className="mt-3 text-base font-semibold text-ink">
            No workspaces yet
          </h2>
          <p className="mx-auto mt-2 max-w-xs text-sm text-stone-600">
            Create your first workspace from a document, a web concept, or both.
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-4 rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900"
          >
            Create a workspace
          </button>
        </div>
      )}

      {!loading && !error && workspaces.length > 0 && filtered.length === 0 && (
        <p className="mt-6 text-sm text-stone-500">
          No workspaces match your search.
        </p>
      )}

      {!loading && !error && filtered.length > 0 && (
        <ul className="space-y-2">
          {filtered.map((workspace) => (
            <li
              key={workspace.id}
              className={`rounded-xl border p-3 ${
                workspace.id === activeWorkspaceId
                  ? 'border-moss bg-leaf/30'
                  : 'border-stone-200 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <Link
                  to={`/workspaces/${workspace.id}`}
                  onClick={onClose}
                  className="min-w-0 flex-1 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-moss/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="min-w-0 truncate text-sm font-semibold text-ink">
                      {workspace.title}
                    </h2>
                    <StatusBadge status={workspace.status} />
                  </div>
                  {workspace.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-stone-600">
                      {workspace.description}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 font-medium text-stone-700">
                      {MODE_LABELS[workspace.mode] ?? workspace.mode}
                    </span>
                    <span>
                      {workspace.node_count}{' '}
                      {workspace.node_count === 1 ? 'node' : 'nodes'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-stone-400">
                    Updated {formatUpdatedAt(workspace.updated_at)}
                  </p>
                </Link>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(workspace)}
                  aria-label={`Delete ${workspace.title}`}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )

  const modals = (
    <>
      <NewWorkspaceModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(workspaceId) => {
          setModalOpen(false)
          onClose?.()
          navigate(`/workspaces/${workspaceId}`)
        }}
      />
      <DeleteWorkspaceDialog
        workspace={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(workspaceId) => {
          setWorkspaces((current) =>
            current.filter((workspace) => workspace.id !== workspaceId),
          )
          setDeleteTarget(null)
        }}
      />
    </>
  )

  if (mode === 'page') {
    return (
      <div className="mx-auto flex h-[100dvh] max-w-xl flex-col">
        <header className="shrink-0 px-4 pb-4 pt-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-base font-semibold text-moss"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-leaf text-base">
              अ
            </span>
            Anveshan
          </Link>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-ink">Your library</h1>
              <p className="mt-1 text-sm text-stone-600">
                Start with a document or a concept, then explore one branch at a
                time.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900"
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
            className="mt-4 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-ink placeholder:text-stone-400 focus:border-moss focus:outline-none focus:ring-1 focus:ring-moss"
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
          {listContent}
        </div>
        {modals}
      </div>
    )
  }

  return (
    <>
      <div
        className="absolute inset-0 z-20 bg-stone-900/20"
        role="presentation"
        onClick={onClose}
      />
      <aside className="absolute inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-stone-200 bg-white shadow-xl">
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
          {listContent}
        </div>
        {modals}
      </aside>
    </>
  )
}
