import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  expandNode,
  getWorkspace,
  requestRecap,
  retryWorkspace,
  updateWorkspace,
} from '../api/client'
import AddSourceModal from '../components/AddSourceModal'
import ChatPanel from '../components/ChatPanel'
import DeleteWorkspaceDialog from '../components/DeleteWorkspaceDialog'
import GuidePanel, { type QuestionPrefill } from '../components/GuidePanel'
import MindMapCanvas, { type MapViewMode } from '../components/MindMapCanvas'
import OutlineList from '../components/OutlineList'
import WorkspaceHeader from '../components/WorkspaceHeader'
import { useMediaQuery } from '../hooks/useMediaQuery'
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
  const navigate = useNavigate()
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('focus')
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const [languageUpdating, setLanguageUpdating] = useState(false)
  const [languageError, setLanguageError] = useState<string | null>(null)
  const [pendingExpandNodeId, setPendingExpandNodeId] = useState<string | null>(null)
  const [expandError, setExpandError] = useState<string | null>(null)
  const [lastExpandAttempt, setLastExpandAttempt] = useState<{
    nodeId: string
    question?: string
  } | null>(null)
  const [prefillQuestion, setPrefillQuestion] = useState<QuestionPrefill | null>(
    null,
  )
  const [newNodeIds, setNewNodeIds] = useState<string[]>([])
  const [addSourceOpen, setAddSourceOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [dismissedEventIds, setDismissedEventIds] = useState<Set<string>>(
    new Set(),
  )
  const [recapSubmitting, setRecapSubmitting] = useState(false)
  const [recapError, setRecapError] = useState<string | null>(null)
  const [mobileTab, setMobileTab] = useState<'map' | 'guide' | 'chat'>('map')
  const isDesktop = useMediaQuery('(min-width: 1024px)')

  const initializedRef = useRef(false)
  const knownNodeIdsRef = useRef<Set<string>>(new Set())
  const lastHandledDoneJobIdRef = useRef<string | null>(null)
  const lastHandledFailedJobIdRef = useRef<string | null>(null)
  const newHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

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
        const shouldPoll =
          POLLING_STATUSES.includes(data.workspace.status) ||
          data.active_job !== null
        if (shouldPoll) {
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
    return () => {
      if (newHighlightTimerRef.current) {
        clearTimeout(newHighlightTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!id) {
      setDismissedEventIds(new Set())
      return
    }
    try {
      const raw = window.localStorage.getItem(`anveshan-dismissed-events-${id}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          setDismissedEventIds(new Set(parsed.map(String)))
          return
        }
      }
    } catch {
      // Ignore storage failures and start with no dismissed events.
    }
    setDismissedEventIds(new Set())
  }, [id])

  function handleDismissSessionRestart(eventId: string) {
    setDismissedEventIds((previous) => {
      const next = new Set(previous)
      next.add(eventId)
      if (id) {
        try {
          window.localStorage.setItem(
            `anveshan-dismissed-events-${id}`,
            JSON.stringify([...next]),
          )
        } catch {
          // Dismissal still works for this session if storage is unavailable.
        }
      }
      return next
    })
  }

  useEffect(() => {
    if (!snapshot) {
      return
    }
    const nodeIds = new Set(snapshot.nodes.map((node) => node.id))
    const lastJob = snapshot.last_job

    if (!initializedRef.current) {
      initializedRef.current = true
      knownNodeIdsRef.current = nodeIds
      if (lastJob?.type === 'expand_node' && lastJob.status === 'done') {
        lastHandledDoneJobIdRef.current = lastJob.id
      }
      if (lastJob?.type === 'expand_node' && lastJob.status === 'failed') {
        lastHandledFailedJobIdRef.current = lastJob.id
      }
      return
    }

    if (
      lastJob &&
      lastJob.type === 'expand_node' &&
      lastJob.status === 'done' &&
      lastJob.id !== lastHandledDoneJobIdRef.current
    ) {
      lastHandledDoneJobIdRef.current = lastJob.id
      const addedIds = snapshot.nodes
        .filter((node) => !knownNodeIdsRef.current.has(node.id))
        .map((node) => node.id)
      setNewNodeIds(addedIds)
      setPendingExpandNodeId(null)
      setExpandError(null)
      if (newHighlightTimerRef.current) {
        clearTimeout(newHighlightTimerRef.current)
      }
      newHighlightTimerRef.current = setTimeout(() => {
        setNewNodeIds([])
      }, 4000)
    }

    if (
      lastJob &&
      lastJob.type === 'expand_node' &&
      lastJob.status === 'failed' &&
      lastJob.id !== lastHandledFailedJobIdRef.current
    ) {
      lastHandledFailedJobIdRef.current = lastJob.id
      setPendingExpandNodeId(null)
    }

    if (snapshot.active_job?.type === 'expand_node') {
      setPendingExpandNodeId(null)
    }

    knownNodeIdsRef.current = nodeIds
  }, [snapshot])

  useEffect(() => {
    setFocusedNodeId(null)
    setSelectedNodeId(null)
    setMapViewMode('focus')
  }, [id])

  useEffect(() => {
    if (!snapshot || !selectedNodeId) {
      return
    }
    if (!snapshot.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [snapshot, selectedNodeId])

  useEffect(() => {
    if (!snapshot || !focusedNodeId) {
      return
    }
    if (!snapshot.nodes.some((node) => node.id === focusedNodeId)) {
      setFocusedNodeId(null)
    }
  }, [snapshot, focusedNodeId])

  const handleFocusNode = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId)
    setSelectedNodeId(nodeId)
    setMapViewMode('focus')
    setExpandError(null)
    setPrefillQuestion(null)
  }, [])

  const handleOverview = useCallback(() => {
    setFocusedNodeId(null)
    setSelectedNodeId(null)
    setMapViewMode('focus')
    setExpandError(null)
    setPrefillQuestion(null)
  }, [])

  const handleClearNodeContext = useCallback(() => {
    setSelectedNodeId(null)
  }, [])

  const handleExpand = useCallback(
    async (nodeId: string, question?: string) => {
      if (!id) {
        return
      }
      setExpandError(null)
      setPendingExpandNodeId(nodeId)
      setFocusedNodeId(nodeId)
      setSelectedNodeId(nodeId)
      setMapViewMode('focus')
      setPrefillQuestion(null)
      setLastExpandAttempt({ nodeId, question })
      try {
        await expandNode(id, nodeId, question)
        setReloadKey((key) => key + 1)
      } catch (err) {
        setPendingExpandNodeId(null)
        setExpandError(
          err instanceof Error ? err.message : 'Could not expand this branch.',
        )
        setReloadKey((key) => key + 1)
      }
    },
    [id],
  )

  const handleExploreFromNode = useCallback(
    (nodeId: string) => {
      void handleExpand(nodeId)
    },
    [handleExpand],
  )

  const handlePrefillQuestion = useCallback((nodeId: string, question: string) => {
    setFocusedNodeId(nodeId)
    setSelectedNodeId(nodeId)
    setMapViewMode('focus')
    setExpandError(null)
    setPrefillQuestion({ nodeId, question, key: Date.now() })
  }, [])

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

  async function handleRecap() {
    if (!id) {
      return
    }
    setRecapError(null)
    setRecapSubmitting(true)
    try {
      await requestRecap(id)
      setReloadKey((key) => key + 1)
    } catch (err) {
      setRecapError(
        err instanceof Error ? err.message : 'Could not create recap.',
      )
    } finally {
      setRecapSubmitting(false)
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

  const {
    workspace,
    documents,
    nodes,
    sources,
    messages,
    active_job,
    last_job,
    notices,
    recap,
  } = snapshot
  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null
  const isPolling = POLLING_STATUSES.includes(workspace.status)
  const addingDocument = active_job?.type === 'add_document'
  const creatingRecap = active_job?.type === 'recap'
  const showProgress = isPolling || Boolean(addingDocument) || creatingRecap
  const progress =
    addingDocument && !isPolling
      ? {
          title: 'Adding your source…',
          detail: 'Uploading and indexing the document for future questions.',
        }
      : creatingRecap && !isPolling
        ? {
            title: 'Creating your recap…',
            detail: 'Summarizing explored branches and writing recall questions.',
          }
        : progressMessage(workspace)
  const sessionRestartNotice =
    notices.find(
      (notice) =>
        notice.type === 'session_restarted' &&
        !dismissedEventIds.has(notice.id),
    ) ?? null
  const visibleNotices = notices.filter(
    (notice) => notice.type !== 'session_restarted',
  )

  const activeExpandJob =
    active_job?.type === 'expand_node' ? active_job : null
  const expandingNodeId =
    activeExpandJob && typeof activeExpandJob.payload.node_id === 'string'
      ? activeExpandJob.payload.node_id
      : pendingExpandNodeId
  const actionsDisabled = Boolean(active_job) || pendingExpandNodeId !== null
  const failedExpandJob =
    last_job &&
    last_job.type === 'expand_node' &&
    last_job.status === 'failed' &&
    selectedNodeId &&
    last_job.payload.node_id === selectedNodeId
      ? last_job
      : null
  const expansionError =
    expandError ??
    (failedExpandJob
      ? failedExpandJob.error_message ?? 'Could not expand this branch.'
      : null)
  const failedRecapJob =
    last_job && last_job.type === 'recap' && last_job.status === 'failed'
      ? last_job
      : null
  const recapFailure =
    recapError ??
    (failedRecapJob
      ? failedRecapJob.error_message ?? 'Could not create recap.'
      : null)
  const exploredCount = nodes.filter((node) => Boolean(node.explored_at)).length
  const recapDisabled =
    workspace.status !== 'ready' ||
    Boolean(active_job) ||
    recapSubmitting ||
    exploredCount === 0
  const recapLoading = recapSubmitting || creatingRecap

  function handleRetryExpansion() {
    if (failedExpandJob) {
      const nodeId =
        typeof failedExpandJob.payload.node_id === 'string'
          ? failedExpandJob.payload.node_id
          : selectedNodeId
      const question =
        typeof failedExpandJob.payload.question === 'string'
          ? failedExpandJob.payload.question
          : undefined
      if (nodeId) {
        void handleExpand(nodeId, question)
      }
      return
    }
    if (lastExpandAttempt) {
      void handleExpand(lastExpandAttempt.nodeId, lastExpandAttempt.question)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <Link to="/" className="text-sm font-medium text-moss hover:underline">
          ← Back to library
        </Link>
      </div>

      {sessionRestartNotice && (
        <section
          role="status"
          data-testid="session-reset-banner"
          className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <p>{sessionRestartNotice.message}</p>
          <button
            type="button"
            onClick={() => handleDismissSessionRestart(sessionRestartNotice.id)}
            className="shrink-0 font-semibold underline"
          >
            Dismiss
          </button>
        </section>
      )}

      {error && (
        <section
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="shrink-0 font-semibold underline"
          >
            Try again
          </button>
        </section>
      )}

      <WorkspaceHeader
        workspace={workspace}
        nodes={nodes}
        onLanguageChange={(code) => void handleLanguageChange(code)}
        languageUpdating={languageUpdating}
        languageError={languageError}
        onAddSource={() => setAddSourceOpen(true)}
        addSourceDisabled={workspace.status !== 'ready' || Boolean(active_job)}
        onRecap={() => void handleRecap()}
        recapDisabled={recapDisabled}
        recapLoading={recapLoading}
        onDelete={() => setDeleteOpen(true)}
        deleteDisabled={Boolean(active_job)}
      />

      {recapFailure && (
        <section
          role="alert"
          data-testid="recap-error"
          className="flex items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p>{recapFailure}</p>
          <button
            type="button"
            onClick={() => void handleRecap()}
            disabled={recapDisabled || recapLoading}
            className="shrink-0 font-semibold underline disabled:cursor-not-allowed disabled:opacity-60"
          >
            Retry
          </button>
        </section>
      )}

      {showProgress && (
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
        isDesktop ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <MindMapCanvas
              nodes={nodes}
              sources={sources}
              focusedNodeId={focusedNodeId}
              viewMode={mapViewMode}
              onViewModeChange={setMapViewMode}
              expandingNodeId={expandingNodeId}
              newNodeIds={newNodeIds}
              actionsDisabled={actionsDisabled}
              onFocusNode={handleFocusNode}
              onOverview={handleOverview}
              onExplore={handleExploreFromNode}
            />
            <GuidePanel
              workspace={workspace}
              nodes={nodes}
              sources={sources}
              selectedNode={selectedNode}
              onClearSelection={handleOverview}
              onClearNodeContext={handleClearNodeContext}
              onSelectNode={handleFocusNode}
              onExpand={(nodeId, question) => void handleExpand(nodeId, question)}
              expandingNodeId={expandingNodeId}
              actionsDisabled={actionsDisabled}
              expansionError={expansionError}
              onRetryExpansion={handleRetryExpansion}
              prefillQuestion={prefillQuestion}
              onPrefillQuestion={handlePrefillQuestion}
              messages={messages}
              onRefreshChat={() => setReloadKey((key) => key + 1)}
              chatDisabled={actionsDisabled}
              recap={recap}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div
              role="tablist"
              aria-label="Workspace views"
              className="grid grid-cols-3 gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm"
            >
              {(
                [
                  { id: 'map', label: 'Map' },
                  { id: 'guide', label: 'Guide' },
                  { id: 'chat', label: 'Chat' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === tab.id}
                  onClick={() => setMobileTab(tab.id)}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                    mobileTab === tab.id
                      ? 'bg-moss text-white'
                      : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {mobileTab === 'map' && (
              <div className="space-y-4">
                <MindMapCanvas
                  nodes={nodes}
                  sources={sources}
                  focusedNodeId={focusedNodeId}
                  viewMode={mapViewMode}
                  onViewModeChange={setMapViewMode}
                  expandingNodeId={expandingNodeId}
                  newNodeIds={newNodeIds}
                  actionsDisabled={actionsDisabled}
                  onFocusNode={handleFocusNode}
                  onOverview={handleOverview}
                  onExplore={handleExploreFromNode}
                />
                <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
                    Outline
                  </h2>
                  <p className="mt-1 text-xs text-stone-500">
                    A text view of the map for small screens.
                  </p>
                  <div className="mt-3">
                    <OutlineList
                      nodes={nodes}
                      sources={sources}
                      selectedNodeId={selectedNodeId}
                      onSelectNode={(nodeId) => {
                        handleFocusNode(nodeId)
                        setMobileTab('guide')
                      }}
                    />
                  </div>
                </section>
              </div>
            )}

            {mobileTab === 'guide' && (
              <GuidePanel
                workspace={workspace}
                nodes={nodes}
                sources={sources}
                selectedNode={selectedNode}
                onClearSelection={handleOverview}
                onClearNodeContext={handleClearNodeContext}
                onSelectNode={handleFocusNode}
                onExpand={(nodeId, question) => void handleExpand(nodeId, question)}
                expandingNodeId={expandingNodeId}
                actionsDisabled={actionsDisabled}
                expansionError={expansionError}
                onRetryExpansion={handleRetryExpansion}
                prefillQuestion={prefillQuestion}
                onPrefillQuestion={handlePrefillQuestion}
                messages={messages}
                onRefreshChat={() => setReloadKey((key) => key + 1)}
                chatDisabled={actionsDisabled}
                recap={recap}
                showChat={false}
              />
            )}

            {mobileTab === 'chat' && (
              <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                <ChatPanel
                  workspace={workspace}
                  messages={messages}
                  selectedNode={selectedNode}
                  onClearNodeContext={handleClearNodeContext}
                  disabled={actionsDisabled}
                  onRefresh={() => setReloadKey((key) => key + 1)}
                />
              </section>
            )}
          </div>
        )
      )}

      {visibleNotices.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
            Notices
          </h2>
          <ul className="mt-3 space-y-2 text-sm text-stone-600">
            {visibleNotices.map((notice) => (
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

      <AddSourceModal
        workspaceId={workspace.id}
        open={addSourceOpen}
        onClose={() => setAddSourceOpen(false)}
        onUploaded={() => {
          setAddSourceOpen(false)
          setReloadKey((key) => key + 1)
        }}
      />

      <DeleteWorkspaceDialog
        workspace={deleteOpen ? workspace : null}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => {
          setDeleteOpen(false)
          navigate('/', { replace: true })
        }}
      />
    </div>
  )
}
