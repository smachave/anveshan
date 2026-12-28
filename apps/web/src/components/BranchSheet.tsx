import type { MessageRecord } from '../types'
import BranchContent, { type BranchContentProps } from './BranchContent'
import ChatPanel from './ChatPanel'
import { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'
import { buildDigestSpeech } from './branchDigestHelpers'
import type { MapViewMode } from './MapToolbar'

export type SheetSnap = 'peek' | 'half' | 'full'

interface BranchSheetProps extends BranchContentProps {
  panelTab: 'branch' | 'guide'
  onPanelTabChange: (tab: 'branch' | 'guide') => void
  onDrillDown: (nodeId: string) => void
  focusedNodeId: string | null
  mapViewMode: MapViewMode
  sheetSnap: SheetSnap
  onSnapChange: (snap: SheetSnap) => void
  onClearNodeContext?: () => void
  messages: MessageRecord[]
  onRefreshChat?: () => void
  chatDisabled?: boolean
}

const SNAP_HEIGHTS: Record<SheetSnap, string> = {
  peek: '96px',
  half: '50dvh',
  full: '88dvh',
}

const NEXT_SNAP: Record<SheetSnap, SheetSnap> = {
  peek: 'half',
  half: 'full',
  full: 'peek',
}

export default function BranchSheet({
  workspace,
  nodes,
  sources,
  selectedNode,
  panelTab,
  onPanelTabChange,
  onDrillDown,
  focusedNodeId,
  mapViewMode,
  sheetSnap,
  onSnapChange,
  onClearSelection,
  onClearNodeContext = onClearSelection,
  onExpand,
  expandingNodeId = null,
  actionsDisabled = false,
  expansionError = null,
  onRetryExpansion,
  prefillQuestion = null,
  onPrefillQuestion,
  messages,
  onRefreshChat,
  chatDisabled = false,
  recap = null,
}: BranchSheetProps) {
  const rootNode = nodes.find((node) => node.depth === 0) ?? null
  const activeNode = selectedNode ?? rootNode
  const explored = selectedNode ? Boolean(selectedNode.explored_at) : false
  const hasChildren = selectedNode
    ? nodes.some((node) => node.parent_id === selectedNode.id)
    : false
  const showFocus =
    selectedNode !== null &&
    !(mapViewMode === 'focus' && focusedNodeId === selectedNode.id)
  const showExplore = selectedNode !== null && !explored
  const isExpandingThis =
    selectedNode !== null && expandingNodeId === selectedNode.id
  const controlsDisabled = actionsDisabled || Boolean(expandingNodeId)

  function cycleSnap() {
    onSnapChange(NEXT_SNAP[sheetSnap])
  }

  return (
    <div
      data-testid="branch-sheet"
      className="absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-2xl border-t border-stone-200 bg-white shadow-2xl transition-[height] duration-200"
      style={{ height: SNAP_HEIGHTS[sheetSnap] }}
    >
      <div
        data-testid="guide-panel"
        className="flex min-h-0 flex-1 flex-col"
      >
      <header
        className="relative shrink-0 border-b border-stone-200 px-4 pb-2 pt-5"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button')) {
            return
          }
          cycleSnap()
        }}
      >
        <button
          type="button"
          onClick={cycleSnap}
          aria-label="Expand branch panel"
          className="absolute left-1/2 top-1.5 -translate-x-1/2 rounded-full px-3 py-1"
        >
          <span className="block h-1 w-10 rounded-full bg-stone-300" />
        </button>

        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Branch panel views"
            data-testid="panel-tabs"
            className="flex rounded-lg bg-stone-100 p-0.5"
          >
            {(
              [
                { id: 'branch', label: 'Branch' },
                { id: 'guide', label: 'Guide' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={panelTab === tab.id}
                onClick={() => onPanelTabChange(tab.id)}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  panelTab === tab.id
                    ? 'bg-white text-moss shadow-sm'
                    : 'text-stone-600 hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onSnapChange('peek')}
            aria-label="Collapse branch panel"
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
          >
            ×
          </button>
        </div>

        <div className="mt-1.5 flex min-w-0 items-center gap-2">
          <p className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
            {selectedNode
              ? selectedNode.depth === 0
                ? 'Root'
                : 'Selected branch'
              : 'Workspace overview'}
          </p>
          <h2 className="min-w-0 truncate text-sm font-semibold text-ink">
            {selectedNode ? (
              <InlineText text={selectedNode.title} />
            ) : (
              workspace.title
            )}
          </h2>
          {selectedNode && explored && (
            <span className="shrink-0 rounded-full bg-leaf px-2 py-0.5 text-[10px] font-semibold text-moss">
              Explored
            </span>
          )}
          {selectedNode && explored && hasChildren && (
            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Go deeper
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {activeNode && (
            <SpeakerButton
              text={buildDigestSpeech(activeNode)}
              languageCode={workspace.language_code}
              speaker={workspace.tts_speaker}
              workspaceId={workspace.id}
            />
          )}
          {showFocus && selectedNode && (
            <button
              type="button"
              data-testid="branch-focus-button"
              onClick={() => onDrillDown(selectedNode.id)}
              className="rounded-full border border-moss/40 bg-white px-2.5 py-1 text-xs font-semibold text-moss transition hover:bg-leaf"
            >
              Focus
            </button>
          )}
          {showExplore && selectedNode && (
            <button
              type="button"
              data-testid="branch-explore-button"
              onClick={() => onExpand(selectedNode.id)}
              disabled={controlsDisabled}
              className="rounded-full bg-moss px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isExpandingThis ? 'Researching…' : 'Explore this branch'}
            </button>
          )}
        </div>
      </header>

      {panelTab === 'guide' ? (
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <h3 className="shrink-0 text-xs font-semibold uppercase tracking-wide text-stone-500">
            Ask the guide
          </h3>
          <div className="mt-2 min-h-0 flex-1">
            <ChatPanel
              workspace={workspace}
              messages={messages}
              selectedNode={selectedNode}
              onClearNodeContext={onClearNodeContext}
              disabled={chatDisabled}
              onRefresh={onRefreshChat}
              embedded
            />
          </div>
        </div>
      ) : (
        <BranchContent
          workspace={workspace}
          nodes={nodes}
          sources={sources}
          selectedNode={selectedNode}
          onClearSelection={onClearSelection}
          onExpand={onExpand}
          expandingNodeId={expandingNodeId}
          actionsDisabled={actionsDisabled}
          expansionError={expansionError}
          onRetryExpansion={onRetryExpansion}
          prefillQuestion={prefillQuestion}
          onPrefillQuestion={onPrefillQuestion}
          recap={recap}
        />
      )}
      </div>
    </div>
  )
}
