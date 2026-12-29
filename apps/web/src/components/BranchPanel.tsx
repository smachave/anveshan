import BranchContent, {
  type BranchContentProps,
  type QuestionPrefill,
} from './BranchContent'
import { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'
import { buildDigestSpeech } from './branchDigestHelpers'
import { ExploreBranchIcon } from './icons'

export type { QuestionPrefill }

export interface BranchPanelProps extends BranchContentProps {
  onClosePanel: () => void
}

export default function BranchPanel({
  workspace,
  nodes,
  sources,
  selectedNode,
  onClosePanel,
  onClearSelection,
  onExpand,
  expandingNodeId = null,
  actionsDisabled = false,
  expansionError = null,
  onRetryExpansion,
  prefillQuestion = null,
  onPrefillQuestion,
}: BranchPanelProps) {
  const rootNode = nodes.find((node) => node.depth === 0) ?? null
  const activeNode = selectedNode ?? rootNode
  const explored = selectedNode ? Boolean(selectedNode.explored_at) : false
  const hasChildren = selectedNode
    ? nodes.some((node) => node.parent_id === selectedNode.id)
    : false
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
        <div
          data-testid="branch-header-meta"
          className="flex flex-wrap items-center gap-x-2 gap-y-1"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            {selectedNode
              ? selectedNode.depth === 0
                ? 'Root'
                : 'Selected branch'
              : 'Workspace overview'}
          </p>
          <div className="ml-auto flex items-center gap-1.5">
            {selectedNode && explored && (
              <span className="rounded-full bg-leaf px-2 py-0.5 text-xs font-semibold text-moss">
                Explored
              </span>
            )}
            {selectedNode && explored && hasChildren && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                Go deeper
              </span>
            )}
            <button
              type="button"
              onClick={onClosePanel}
              aria-label="Close branch panel"
              className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
            >
              ×
            </button>
          </div>
        </div>

        <h2 className="mt-1.5 break-words text-lg font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
          {selectedNode ? (
            <InlineText text={selectedNode.title} />
          ) : (
            workspace.title
          )}
        </h2>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {activeNode && (
            <SpeakerButton
              text={buildDigestSpeech(activeNode)}
              languageCode={workspace.language_code}
              speaker={workspace.tts_speaker}
              workspaceId={workspace.id}
            />
          )}
          {showExplore && selectedNode && (
            <button
              type="button"
              data-testid="branch-explore-button"
              onClick={() => onExpand(selectedNode.id)}
              disabled={controlsDisabled}
              className="inline-flex items-center gap-1.5 rounded-full bg-moss px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ExploreBranchIcon />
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
      />
    </aside>
  )
}
