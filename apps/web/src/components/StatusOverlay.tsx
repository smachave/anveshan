import { useState } from 'react'
import type {
  DocumentRecord,
  JobRecord,
  Workspace,
  WorkspaceEventRecord,
} from '../types'

export function progressMessage(workspace: Workspace): {
  title: string
  detail: string
} {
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

export function getWorkspaceProgress(
  workspace: Workspace,
  activeJob: JobRecord | null,
  isPolling: boolean,
): { title: string; detail: string } {
  const addingDocument = activeJob?.type === 'add_document'
  const creatingRecap = activeJob?.type === 'recap'
  if (addingDocument && !isPolling) {
    return {
      title: 'Adding your source…',
      detail: 'Uploading and indexing the document for future questions.',
    }
  }
  if (creatingRecap && !isPolling) {
    return {
      title: 'Creating your recap…',
      detail: 'Summarizing explored branches and writing recall questions.',
    }
  }
  return progressMessage(workspace)
}

interface StatusOverlayProps {
  workspace: Workspace
  nodesCount: number
  documents: DocumentRecord[]
  showProgress: boolean
  progress: { title: string; detail: string }
  activeJob: JobRecord | null
  sessionRestartNotice: WorkspaceEventRecord | null
  onDismissSessionRestart: (eventId: string) => void
  error: string | null
  onRetryError: () => void
  recapFailure: string | null
  onRetryRecap: () => void
  recapDisabled: boolean
  recapLoading: boolean
  retrying: boolean
  retryError: string | null
  onRetryWorkspace: () => void
}

export default function StatusOverlay({
  workspace,
  nodesCount,
  documents,
  showProgress,
  progress,
  activeJob,
  sessionRestartNotice,
  onDismissSessionRestart,
  error,
  onRetryError,
  recapFailure,
  onRetryRecap,
  recapDisabled,
  recapLoading,
  retrying,
  retryError,
  onRetryWorkspace,
}: StatusOverlayProps) {
  const [progressOpen, setProgressOpen] = useState(false)

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <div className="absolute inset-x-0 top-3 flex flex-col items-center gap-2 px-4">
        {sessionRestartNotice && (
          <section
            role="status"
            data-testid="session-reset-banner"
            className="pointer-events-auto flex w-full max-w-xl items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-sm"
          >
            <p>{sessionRestartNotice.message}</p>
            <button
              type="button"
              onClick={() => onDismissSessionRestart(sessionRestartNotice.id)}
              className="shrink-0 font-semibold underline"
            >
              Dismiss
            </button>
          </section>
        )}

        {error && (
          <section
            role="alert"
            className="pointer-events-auto flex w-full max-w-xl items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-sm"
          >
            <p>{error}</p>
            <button
              type="button"
              onClick={onRetryError}
              className="shrink-0 font-semibold underline"
            >
              Try again
            </button>
          </section>
        )}

        {recapFailure && (
          <section
            role="alert"
            data-testid="recap-error"
            className="pointer-events-auto flex w-full max-w-xl items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-sm"
          >
            <p>{recapFailure}</p>
            <button
              type="button"
              onClick={onRetryRecap}
              disabled={recapDisabled || recapLoading}
              className="shrink-0 font-semibold underline disabled:cursor-not-allowed disabled:opacity-60"
            >
              Retry
            </button>
          </section>
        )}

        {showProgress && (
          <div className="pointer-events-auto relative">
            <button
              type="button"
              data-testid="status-pill"
              aria-expanded={progressOpen}
              aria-live="polite"
              onClick={() => setProgressOpen((open) => !open)}
              className="flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900 shadow-sm"
            >
              <span
                className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-amber-300 border-t-amber-800"
                aria-hidden="true"
              />
              <span role="status">{progress.title}</span>
            </button>
            <div
              className={`absolute left-1/2 top-full z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 shadow-lg ${
                progressOpen ? 'block' : 'hidden'
              }`}
            >
              <p className="text-sm text-amber-800">{progress.detail}</p>
              {activeJob && (
                <p className="mt-2 text-xs opacity-80">
                  Active job: {activeJob.type} ({activeJob.status}, attempt{' '}
                  {activeJob.attempts}/{activeJob.max_attempts})
                </p>
              )}
              {documents.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {documents.map((document) => (
                    <li
                      key={document.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white/60 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 truncate font-medium text-ink">
                        {document.filename}
                      </span>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs text-stone-600">
                        {document.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {(workspace.status === 'error' || workspace.status === 'provisioned') && (
        <section
          className={`pointer-events-auto absolute left-1/2 top-1/2 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border p-6 shadow-xl ${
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
              <h2 className="text-base font-semibold">
                Map generation has not started
              </h2>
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
            onClick={onRetryWorkspace}
            disabled={retrying}
            className="mt-4 rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        </section>
      )}

      {workspace.status === 'ready' && nodesCount === 0 && (
        <section className="pointer-events-auto absolute left-1/2 top-1/2 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-ink">No map nodes yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-stone-600">
            This workspace is ready, but its map is empty. Try retrying the
            workspace to generate the starting map.
          </p>
        </section>
      )}
    </div>
  )
}
