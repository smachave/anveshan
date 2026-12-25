import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listWorkspaces } from '../api/client'
import NewWorkspaceModal from '../components/NewWorkspaceModal'
import StatusBadge from '../components/StatusBadge'
import { LANGUAGE_BY_CODE, MODE_LABELS } from '../constants/languages'
import type { Workspace } from '../types'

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

export default function LibraryPage() {
  const navigate = useNavigate()
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)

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
    void load()
  }, [load])

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Your library</h1>
          <p className="mt-1 text-sm text-stone-600">
            Start with a document or a concept, then explore one branch at a time.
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

      {loading && (
        <p className="mt-8 text-sm text-stone-500" role="status">
          Loading workspaces…
        </p>
      )}

      {error && !loading && (
        <div className="mt-8 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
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
        <div className="mt-8 rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-leaf text-xl text-moss">
            ✦
          </div>
          <h2 className="mt-4 text-lg font-semibold text-ink">No workspaces yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-stone-600">
            Create your first workspace from a document, a web concept, or both.
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-5 rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900"
          >
            Create a workspace
          </button>
        </div>
      )}

      {!loading && !error && workspaces.length > 0 && (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {workspaces.map((workspace) => (
            <li key={workspace.id}>
              <Link
                to={`/workspaces/${workspace.id}`}
                className="block h-full rounded-2xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-moss/40 hover:shadow-md"
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-base font-semibold text-ink">{workspace.title}</h2>
                  <StatusBadge status={workspace.status} />
                </div>
                {workspace.description && (
                  <p className="mt-2 line-clamp-2 text-sm text-stone-600">
                    {workspace.description}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 font-medium text-stone-700">
                    {MODE_LABELS[workspace.mode] ?? workspace.mode}
                  </span>
                  <span>
                    {LANGUAGE_BY_CODE[workspace.language_code]?.name ??
                      workspace.language_code}
                  </span>
                  <span>
                    {workspace.node_count}{' '}
                    {workspace.node_count === 1 ? 'node' : 'nodes'}
                  </span>
                </div>
                <p className="mt-3 text-xs text-stone-400">
                  Updated {formatUpdatedAt(workspace.updated_at)}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <NewWorkspaceModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(workspaceId) => {
          setModalOpen(false)
          navigate(`/workspaces/${workspaceId}`)
        }}
      />
    </div>
  )
}
