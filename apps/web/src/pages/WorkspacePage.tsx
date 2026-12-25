import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getWorkspace, retryWorkspace, updateWorkspace } from '../api/client'
import GuidePanel from '../components/GuidePanel'
import MindMapCanvas from '../components/MindMapCanvas'
import WorkspaceHeader from '../components/WorkspaceHeader'
import type { Workspace, WorkspaceSnapshot, WorkspaceStatus } from '../types'

const POLLING_STATUSES: WorkspaceStatus[] = [
  'queued',
  'provisioning',
  'ingesting',
  'building_map',
]

function progressMessage(workspace: Workspace): { title: string; detail: string } {
  switch (workspace.status) {
    case 'queued':
      return {
        title: 'Queued',
        detail: 'Waiting for the worker to pick up this workspace.',
      }
    case 'provisioning':
      return workspace.mode === 'web'
        ? {
            title: 'Researching the topic…',
            detail: 'Preparing the builder and tutor agents.',
          }
        : {
            title: 'Reading your document…',
            detail: 'Setting up the knowledge base and agents.',
          }
    case 'ingesting':
      return {
        title: 'Reading your document…',
        detail: 'Preparing your document for the map.',
      }
    case 'building_map':
      return workspace.mode === 'web'
        ? {
            title: 'Researching the topic…',
            detail: 'Building your starting map…',
          }
        : {
            title: 'Building your starting map…',
            detail: 'Surveying your sources and drafting the branches.',
          }
    case 'provisioned':
      return {
        title: 'Provisioned',
        detail: 'Map generation has not started yet.',
      }
    case 'ready':
      return {
        title: 'Ready',
        detail: 'Your mind map is available.',
      }
    case 'error':
      return {
        title: 'Something went wrong',
        detail: workspace.error_message ?? 'The workspace could not be prepared.',
      }
    default:
      return { title: workspace.status, detail: '' }
  }
}

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>()
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const [languageUpdating, setLanguageUpdating] = useState(false)
  const [languageError, setLanguageError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function poll() {
      if (!id) {
        return
      }
      try {
        const data = await getWorkspace(id)
        if (cancelled) {
          return
        }
        setSnapshot(data)
        setError(null)
        setLoading(false)
        if (POLLING_STATUSES.includes(data.workspace.status)) {
          timer = setTimeout(poll, 1500)
        }
      } catch (err) {
        if (cancelled) {
          return
        }
        setError(err instanceof Error ? err.message : 'Could not load workspace.')
        setLoading(false)
      }
    }

    setLoading(true)
    void poll()
    return () => {
      cancelled = true
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [id, reloadKey])

  useEffect(() => {
    if (!snapshot || !selectedNodeId) {
      return
    }
    if (!snapshot.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [snapshot, selectedNodeId])

  async function handleRetry() {
    if (!id) {
      return
    }
    setRetrying(true)
    setRetryError(null)
    try {
      await retryWorkspace(id)
      setSnapshot((previous) =>
        previous
          ? {
              ...previous,
              workspace: {
                ...previous.workspace,
                status: 'queued',
                error_message: null,
              },
            }
          : previous,
      )
      setReloadKey((key) => key + 1)
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not retry workspace.')
    } finally {
      setRetrying(false)
    }
  }

  async function handleLanguageChange(languageCode: string) {
    if (!id || !snapshot) {
      return
    }
    setLanguageUpdating(true)
    setLanguageError(null)
    try {
      const updated = await updateWorkspace(id, { language_code: languageCode })
      setSnapshot((previous) =>
        previous
          ? {
              ...previous,
              workspace: { ...previous.workspace, ...updated },
            }
          : previous,
      )
    } catch (err) {
      setLanguageError(
        err instanceof Error ? err.message : 'Could not update language.',
      )
    } finally {
      setLanguageUpdating(false)
    }
  }

  if (loading && !snapshot) {
    return (
      <p className="text-sm text-stone-500" role="status">
        Loading workspace…
      </p>
    )
  }

  if (error && !snapshot) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => setReloadKey((key) => key + 1)}
          className="mt-3 font-semibold underline"
        >
          Try again
        </button>
        <div className="mt-4">
          <Link to="/" className="font-medium text-moss hover:underline">
            ← Back to library
          </Link>
        </div>
      </div>
    )
  }

  if (!snapshot) {
    return null
  }

  const { workspace, documents, nodes, sources, active_job, notices } = snapshot
  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null
  const isPolling = POLLING_STATUSES.includes(workspace.status)
  const progress = progressMessage(workspace)

  return (
    <div className="space-y-5">
      <div>
        <Link to="/" className="text-sm font-medium text-moss hover:underline">
          ← Back to library
        </Link>
      </div>

      <WorkspaceHeader
        workspace={workspace}
        nodes={nodes}
        onLanguageChange={(code) => void handleLanguageChange(code)}
        languageUpdating={languageUpdating}
        languageError={languageError}
      />

      {isPolling && (
        <section
          className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900"
          aria-live="polite"
        >
          <div className="flex items-start gap-3">
            <span
              className="mt-0.5 inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-amber-300 border-t-amber-800"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-base font-semibold" role="status">
                {progress.title}
              </p>
              <p className="mt-1 text-sm text-amber-800">{progress.detail}</p>
              {active_job && (
                <p className="mt-2 text-xs opacity-80">
                  Active job: {active_job.type} ({active_job.status}, attempt{' '}
                  {active_job.attempts}/{active_job.max_attempts})
                </p>
              )}
            </div>
          </div>

          {documents.length > 0 && (
            <ul className="mt-4 space-y-2">
              {documents.map((document) => (
                <li
                  key={document.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white/60 px-3 py-2 text-sm"
                >
                  <span className="font-medium text-ink">{document.filename}</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs text-stone-600">
                    {document.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {(workspace.status === 'error' || workspace.status === 'provisioned') && (
        <section
          className={`rounded-2xl border p-6 ${
            workspace.status === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-stone-200 bg-white text-stone-700'
          }`}
        >
          {workspace.status === 'error' ? (
            <>
              <h2 className="text-base font-semibold">Workspace setup failed</h2>
              <p className="mt-1 text-sm">
                {workspace.error_message ?? 'An unexpected error occurred.'}
              </p>
              <p className="mt-2 text-xs text-red-700">
                Retry will reuse any knowledge base, agents, or documents that were
                already created.
              </p>
            </>
          ) : (
            <>
              <h2 className="text-base font-semibold">Map generation has not started</h2>
              <p className="mt-1 text-sm">
                This workspace was provisioned before initial map generation was
                available. Retry to build the starting map.
              </p>
            </>
          )}
          {retryError && (
            <p className="mt-2 text-sm font-medium text-red-700" role="alert">
              {retryError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void handleRetry()}
            disabled={retrying}
            className="mt-4 rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        </section>
      )}

      {workspace.status === 'ready' && nodes.length === 0 && (
        <section className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center">
          <h2 className="text-lg font-semibold text-ink">No map nodes yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-stone-600">
            This workspace is ready, but its map is empty. Try retrying the
            workspace to generate the starting map.
          </p>
        </section>
      )}

      {workspace.status === 'ready' && nodes.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <MindMapCanvas
            nodes={nodes}
            sources={sources}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            onClearSelection={() => setSelectedNodeId(null)}
          />
          <GuidePanel
            workspace={workspace}
            nodes={nodes}
            sources={sources}
            selectedNode={selectedNode}
            onClearSelection={() => setSelectedNodeId(null)}
          />
        </div>
      )}

      {notices.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
            Notices
          </h2>
          <ul className="mt-3 space-y-2 text-sm text-stone-600">
            {notices.map((notice) => (
              <li key={notice.id} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-moss" />
                <span>{notice.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {documents.length > 0 && workspace.status === 'ready' && (
        <details className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wide text-stone-500">
            Documents ({documents.length})
          </summary>
          <ul className="mt-3 space-y-2">
            {documents.map((document) => (
              <li
                key={document.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2 text-sm"
              >
                <span className="font-medium text-ink">{document.filename}</span>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                  {document.status}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
