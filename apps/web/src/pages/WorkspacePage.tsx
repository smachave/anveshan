import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getWorkspace } from '../api/client'
import StatusBadge from '../components/StatusBadge'
import { LANGUAGE_BY_CODE, MODE_LABELS } from '../constants/languages'
import type { WorkspaceSnapshot, WorkspaceStatus } from '../types'

const TERMINAL_STATUSES: WorkspaceStatus[] = ['provisioned', 'ready', 'error']

const PROGRESS_MESSAGES: Record<string, string> = {
  queued: 'Queued — waiting for the worker to pick up this workspace.',
  provisioning:
    'Provisioning — creating the knowledge base, builder agent, tutor agent, and tutor session…',
  provisioned:
    'Provisioned — the knowledge base and agents are ready. Mind map generation arrives in Phase 2.',
  ingesting: 'Ingesting — preparing your document…',
  building_map: 'Building your mind map…',
  ready: 'Ready — your mind map is available.',
  error: 'Provisioning failed.',
}

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>()
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const load = useCallback(async () => {
    if (!id) {
      setError('Workspace not found.')
      setLoading(false)
      return
    }
    try {
      const data = await getWorkspace(id)
      setSnapshot(data)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspace.')
    } finally {
      setLoading(false)
    }
  }, [id])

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
        if (!TERMINAL_STATUSES.includes(data.workspace.status)) {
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

  const { workspace, documents, active_job, notices, session } = snapshot
  const language = LANGUAGE_BY_CODE[workspace.language_code]

  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm font-medium text-moss hover:underline">
          ← Back to library
        </Link>
      </div>

      <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-ink">{workspace.title}</h1>
            {workspace.description && (
              <p className="mt-1 max-w-2xl text-sm text-stone-600">
                {workspace.description}
              </p>
            )}
          </div>
          <StatusBadge status={workspace.status} testId="workspace-status" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-stone-600">
          <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
            {MODE_LABELS[workspace.mode] ?? workspace.mode}
          </span>
          <span className="rounded-full bg-stone-100 px-2.5 py-1">
            {language ? `${language.name} (${language.code})` : workspace.language_code}
          </span>
          {workspace.tts_speaker && (
            <span className="rounded-full bg-stone-100 px-2.5 py-1">
              Voice: {workspace.tts_speaker}
            </span>
          )}
        </div>

        <div
          className={`mt-5 rounded-xl border px-4 py-3 text-sm ${
            workspace.status === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : workspace.status === 'provisioned' || workspace.status === 'ready'
                ? 'border-green-200 bg-leaf text-moss'
                : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}
        >
          <p>{PROGRESS_MESSAGES[workspace.status] ?? `Status: ${workspace.status}`}</p>
          {workspace.status === 'error' && (
            <div className="mt-2 space-y-1">
              {workspace.error_message && <p>{workspace.error_message}</p>}
              <p className="text-xs">
                Check your Sarvam configuration and worker logs, then create the workspace
                again.
              </p>
            </div>
          )}
          {active_job && (
            <p className="mt-2 text-xs opacity-80">
              Active job: {active_job.type} ({active_job.status}, attempt{' '}
              {active_job.attempts}/{active_job.max_attempts})
            </p>
          )}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
            Provisioning details
          </h2>
          <dl className="mt-4 space-y-3 text-sm">
            <DetailRow label="Workspace ID" value={workspace.id} mono />
            <DetailRow
              label="Knowledge base"
              value={workspace.kb_id ?? 'Not used for web-only workspaces'}
              mono={Boolean(workspace.kb_id)}
            />
            <DetailRow
              label="Builder agent"
              value={
                workspace.builder_agent_id
                  ? `${workspace.builder_agent_id}${
                      workspace.builder_version ? ` (v${workspace.builder_version})` : ''
                    }`
                  : 'Not provisioned yet'
              }
              mono={Boolean(workspace.builder_agent_id)}
            />
            <DetailRow
              label="Tutor agent"
              value={
                workspace.tutor_agent_id
                  ? `${workspace.tutor_agent_id}${
                      workspace.tutor_version ? ` (v${workspace.tutor_version})` : ''
                    }`
                  : 'Not provisioned yet'
              }
              mono={Boolean(workspace.tutor_agent_id)}
            />
            <DetailRow
              label="Tutor session"
              value={session?.session_id ?? 'Not created yet'}
              mono={Boolean(session?.session_id)}
            />
          </dl>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
            Documents
          </h2>
          {documents.length === 0 ? (
            <p className="mt-4 text-sm text-stone-500">
              No documents attached. This workspace uses web research.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {documents.map((document) => (
                <li
                  key={document.id}
                  className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-ink">{document.filename}</span>
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                      {document.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-stone-500">
                    {Math.max(1, Math.round(document.size_bytes / 1024))} KB
                    {document.sarvam_file_id ? ` · Sarvam file ${document.sarvam_file_id}` : ''}
                  </p>
                  {document.error_message && (
                    <p className="mt-1 text-xs text-red-600">{document.error_message}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {notices.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
            Notices
          </h2>
          <ul className="mt-4 space-y-2 text-sm text-stone-600">
            {notices.map((notice) => (
              <li key={notice.id} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-moss" />
                <span>{notice.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function DetailRow({
  label,
  value,
  mono = false,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="text-stone-500">{label}</dt>
      <dd
        className={`break-all text-right text-ink ${mono ? 'font-mono text-xs' : ''}`}
      >
        {value}
      </dd>
    </div>
  )
}
