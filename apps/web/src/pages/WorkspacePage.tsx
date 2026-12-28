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
import BranchPanel, { type QuestionPrefill } from '../components/BranchPanel'
import BranchSheet, { type SheetSnap } from '../components/BranchSheet'
import ChatPanel from '../components/ChatPanel'
import DeleteWorkspaceDialog from '../components/DeleteWorkspaceDialog'
import MindMapCanvas, { type MapViewMode } from '../components/MindMapCanvas'
import StatusOverlay, { getWorkspaceProgress } from '../components/StatusOverlay'
import WorkspaceTopBar from '../components/WorkspaceTopBar'
import WorkspacesSidebar from '../components/WorkspacesSidebar'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { storeBool, storedBool } from '../hooks/useStoredFlag'
import type { WorkspaceSnapshot, WorkspaceStatus } from '../types'

const POLLING_STATUSES: WorkspaceStatus[] = [
  'queued',
  'provisioning',
  'ingesting',
  'building_map',
]

const PANEL_WIDTH = 400

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('whole')
  const [panelOpen, setPanelOpen] = useState(() =>
    storedBool('anveshan-panel-open', true),
  )
  const [chatOpen, setChatOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    storedBool(
      'anveshan-sidebar-open',
      typeof window !== 'undefined' && window.innerWidth >= 1280,
    ),
  )
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half')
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
    storeBool('anveshan-panel-open', panelOpen)
  }, [panelOpen])

  useEffect(() => {
    storeBool('anveshan-sidebar-open', sidebarOpen)
  }, [sidebarOpen])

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
    setMapViewMode('whole')
    setExpandError(null)
    setPrefillQuestion(null)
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

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId)
      setPanelOpen(true)
      setExpandError(null)
      setPrefillQuestion(null)
      const node = snapshot?.nodes.find((item) => item.id === nodeId)
      if (node?.explored_at) {
        setFocusedNodeId(nodeId)
        setMapViewMode('focus')
      }
    },
    [snapshot],
  )

  const handleDrillDown = useCallback(
    (nodeId: string) => {
      handleSelectNode(nodeId)
      setFocusedNodeId(nodeId)
      setMapViewMode('focus')
    },
    [handleSelectNode],
  )

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null)
    setExpandError(null)
    setPrefillQuestion(null)
    if (mapViewMode === 'focus') {
      setFocusedNodeId(null)
    }
  }, [mapViewMode])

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
      setPanelOpen(true)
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
    setSelectedNodeId(nodeId)
    setPanelOpen(true)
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
      <div className="flex h-[100dvh] items-center justify-center">
        <p className="text-sm text-stone-500" role="status">
          Loading workspace…
        </p>
      </div>
    )
  }

  if (error && !snapshot) {
    return (
      <div className="flex h-[100dvh] items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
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
  const progress = getWorkspaceProgress(workspace, active_job, isPolling)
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
  const panelInset =
    isDesktop && (chatOpen || panelOpen) ? PANEL_WIDTH + 24 : 0
  const hasMap = workspace.status === 'ready' && nodes.length > 0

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

  const branchProps = {
    workspace,
    nodes,
    sources,
    selectedNode,
    onClearSelection: handleOverview,
    onExpand: (nodeId: string, question?: string) => void handleExpand(nodeId, question),
    expandingNodeId,
    actionsDisabled,
    expansionError,
    onRetryExpansion: handleRetryExpansion,
    prefillQuestion,
    onPrefillQuestion: handlePrefillQuestion,
    recap,
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden">
      <WorkspaceTopBar
        workspace={workspace}
        nodes={nodes}
        documents={documents}
        notices={visibleNotices}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onLanguageChange={(code) => void handleLanguageChange(code)}
        languageUpdating={languageUpdating}
        languageError={languageError}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen((open) => !open)}
        chatDisabled={!hasMap}
        onAddSource={() => setAddSourceOpen(true)}
        addSourceDisabled={workspace.status !== 'ready' || Boolean(active_job)}
        onRecap={() => void handleRecap()}
        recapDisabled={recapDisabled}
        recapLoading={recapLoading}
        onDelete={() => setDeleteOpen(true)}
        deleteDisabled={Boolean(active_job)}
      />

      <div className="relative min-h-0 flex-1">
        {hasMap && (
          <MindMapCanvas
            nodes={nodes}
            sources={sources}
            focusedNodeId={focusedNodeId}
            selectedNodeId={selectedNodeId}
            viewMode={mapViewMode}
            onViewModeChange={setMapViewMode}
            panelInset={panelInset}
            expandingNodeId={expandingNodeId}
            newNodeIds={newNodeIds}
            actionsDisabled={actionsDisabled}
            onSelectNode={handleSelectNode}
            onDrillDown={handleDrillDown}
            onPaneClick={handlePaneClick}
            onExplore={handleExploreFromNode}
          />
        )}

        <StatusOverlay
          workspace={workspace}
          nodesCount={nodes.length}
          documents={documents}
          showProgress={showProgress}
          progress={progress}
          activeJob={active_job}
          sessionRestartNotice={sessionRestartNotice}
          onDismissSessionRestart={handleDismissSessionRestart}
          error={error}
          onRetryError={() => setReloadKey((key) => key + 1)}
          recapFailure={recapFailure}
          onRetryRecap={() => void handleRecap()}
          recapDisabled={recapDisabled}
          recapLoading={recapLoading}
          retrying={retrying}
          retryError={retryError}
          onRetryWorkspace={() => void handleRetry()}
        />

        {hasMap &&
          (isDesktop ? (
            panelOpen ? (
              <BranchPanel
                {...branchProps}
                onClosePanel={() => setPanelOpen(false)}
                onDrillDown={handleDrillDown}
                focusedNodeId={focusedNodeId}
                mapViewMode={mapViewMode}
              />
            ) : (
              <button
                type="button"
                data-testid="panel-open-button"
                aria-label="Branch"
                onClick={() => setPanelOpen(true)}
                className="absolute right-0 top-1/2 z-20 -translate-y-1/2 rounded-l-xl border border-r-0 border-stone-200 bg-white px-2 py-4 text-xs font-semibold text-stone-600 shadow-lg transition hover:bg-stone-50"
              >
                Branch
              </button>
            )
          ) : (
            <BranchSheet
              {...branchProps}
              onDrillDown={handleDrillDown}
              focusedNodeId={focusedNodeId}
              mapViewMode={mapViewMode}
              sheetSnap={sheetSnap}
              onSnapChange={setSheetSnap}
            />
          ))}

        {hasMap &&
          (isDesktop ? (
            <aside
              data-testid="chat-drawer"
              data-open={chatOpen}
              aria-hidden={!chatOpen}
              className={`absolute bottom-3 right-3 top-3 z-30 flex w-[400px] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl ${
                chatOpen ? '' : 'hidden'
              }`}
            >
              <ChatPanel
                workspace={workspace}
                messages={messages}
                selectedNode={selectedNode}
                onClearNodeContext={handleClearNodeContext}
                disabled={actionsDisabled}
                onRefresh={() => setReloadKey((key) => key + 1)}
                onClose={() => setChatOpen(false)}
                open={chatOpen}
              />
            </aside>
          ) : (
            <div
              data-testid="chat-sheet"
              data-open={chatOpen}
              aria-hidden={!chatOpen}
              className={`absolute inset-0 z-30 flex flex-col overflow-hidden bg-white ${
                chatOpen ? '' : 'hidden'
              }`}
            >
              <ChatPanel
                workspace={workspace}
                messages={messages}
                selectedNode={selectedNode}
                onClearNodeContext={handleClearNodeContext}
                disabled={actionsDisabled}
                onRefresh={() => setReloadKey((key) => key + 1)}
                onClose={() => setChatOpen(false)}
                open={chatOpen}
              />
            </div>
          ))}

        <WorkspacesSidebar
          mode="overlay"
          open={sidebarOpen}
          activeWorkspaceId={workspace.id}
          onClose={() => setSidebarOpen(false)}
        />
      </div>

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
