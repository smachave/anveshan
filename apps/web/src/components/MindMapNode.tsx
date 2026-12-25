import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { NodeRecord } from '../types'

export interface MindMapNodeData extends Record<string, unknown> {
  node: NodeRecord
  sourceCount: number
  selected: boolean
  expanding: boolean
  isNew: boolean
  actionsDisabled: boolean
  onSelect: (nodeId: string) => void
  onExplore: (nodeId: string) => void
}

export type MindMapFlowNode = Node<MindMapNodeData, 'mindMapNode'>

export default function MindMapNode({ data }: NodeProps<MindMapFlowNode>) {
  const {
    node,
    sourceCount,
    selected,
    expanding,
    isNew,
    actionsDisabled,
    onSelect,
    onExplore,
  } = data
  const isRoot = node.depth === 0
  const explored = Boolean(node.explored_at)
  const exploreDisabled = actionsDisabled || expanding

  return (
    <div
      data-testid={`mindmap-node-${node.id}`}
      onClick={() => onSelect(node.id)}
      className={`w-full cursor-pointer rounded-xl border bg-white px-3 py-2.5 text-left shadow-sm transition ${
        selected
          ? 'border-moss ring-2 ring-leaf'
          : 'border-stone-200 hover:border-moss/50 hover:shadow-md'
      } ${isRoot ? 'border-moss/40 bg-leaf/40' : ''} ${
        isNew ? 'new-node-highlight ring-2 ring-amber-300' : ''
      }`}
    >
      {!isRoot && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2 !w-2 !border-0 !bg-stone-400"
        />
      )}

      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${isRoot ? 'Root' : 'Branch'}: ${node.title}`}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect(node.id)
          }
        }}
        className="min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-moss focus-visible:ring-offset-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
              isRoot ? 'bg-moss text-white' : 'bg-stone-100 text-stone-600'
            }`}
          >
            {isRoot ? 'Root' : 'Branch'}
          </span>
          <div className="flex items-center gap-1.5">
            {expanding && (
              <span
                className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-300 border-t-amber-800"
                role="status"
                aria-label="Researching branch"
              />
            )}
            {explored && (
              <span className="rounded-full bg-leaf px-1.5 py-0.5 text-[10px] font-semibold text-moss">
                Explored
              </span>
            )}
          </div>
        </div>

        <h3 className="mt-1.5 break-words text-sm font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
          {node.title}
        </h3>
        {node.hook && (
          <p className="mt-1 line-clamp-2 break-words text-xs leading-snug text-stone-600 [overflow-wrap:anywhere]">
            {node.hook}
          </p>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[11px] text-stone-500">
          {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}
        </span>
        {!isRoot && !explored && (
          <button
            type="button"
            disabled={exploreDisabled}
            aria-label={`Explore ${node.title}`}
            onClick={(event) => {
              event.stopPropagation()
              onExplore(node.id)
            }}
            className="rounded-md border border-moss/40 bg-white px-2 py-0.5 text-[11px] font-medium text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            {expanding ? 'Researching…' : 'Explore'}
          </button>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-0 !bg-stone-400"
      />
    </div>
  )
}
