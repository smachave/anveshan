import BranchContent, {
  type BranchContentProps,
  type QuestionPrefill,
} from './BranchContent'
import { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'
import { buildDigestSpeech } from './branchDigestHelpers'
import type { MapViewMode } from './MapToolbar'

export type { QuestionPrefill }

export interface BranchPanelProps extends BranchContentProps {
  onClosePanel: () => void
  onDrillDown: (nodeId: string) => void
  focusedNodeId: string | null
  mapViewMode: MapViewMode
}

export default function BranchPanel({
  workspace,
  nodes,
  sources,
  selectedNode,
  onClosePanel,
  onDrillDown,
  focusedNodeId,
  mapViewMode,
  onClearSelection,
  onExpand,
  expandingNodeId = null,
  actionsDisabled = false,
  expansionError = null,
  onRetryExpansion,
  prefillQuestion = null,
  onPrefillQuestion,
  recap = null,
}: BranchPanelProps) {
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

  return (
    <aside
      data-testid="branch-panel"
      className="absolute bottom-3 right-3 top-3 z-20 flex w-[400px] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl"
    >
      <header className="shrink-0 border-b border-stone-200 px-4 pb-3 pt-3">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onClosePanel}
            aria-label="Close branch panel"
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
          >
            ×
          </button>
        </div>

        <div className="mt-1 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
              {selectedNode
                ? selectedNode.depth === 0
                  ? 'Root'
                  : 'Selected branch'
                : 'Workspace overview'}
            </p>
            <h2 className="mt-1 line-clamp-2 text-lg font-semibold text-ink">
              {selectedNode ? (
                <InlineText text={selectedNode.title} />
              ) : (
                workspace.title
              )}
            </h2>
          </div>
          {selectedNode && (
            <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
              {explored && (
                <span className="rounded-full bg-leaf px-2 py-0.5 text-xs font-semibold text-moss">
                  Explored
                </span>
              )}
              {explored && hasChildren && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  Go deeper
                </span>
              )}
            </div>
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
    </aside>
  )
}
