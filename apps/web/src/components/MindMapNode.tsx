import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { NodeRecord } from '../types'

export interface MindMapNodeData extends Record<string, unknown> {
  node: NodeRecord
  sourceCount: number
  selected: boolean
  onSelect: (nodeId: string) => void
}

export type MindMapFlowNode = Node<MindMapNodeData, 'mindMapNode'>

export default function MindMapNode({ data }: NodeProps<MindMapFlowNode>) {
  const { node, sourceCount, selected, onSelect } = data
  const isRoot = node.depth === 0
  const explored = Boolean(node.explored_at)

  return (
    <div
      data-testid={`mindmap-node-${node.id}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={() => onSelect(node.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(node.id)
        }
      }}
      className={`w-full cursor-pointer rounded-xl border bg-white px-3 py-2.5 text-left shadow-sm transition ${
        selected
          ? 'border-moss ring-2 ring-leaf'
          : 'border-stone-200 hover:border-moss/50 hover:shadow-md'
      } ${isRoot ? 'border-moss/40 bg-leaf/40' : ''}`}
    >
      {!isRoot && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2 !w-2 !border-0 !bg-stone-400"
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            isRoot ? 'bg-moss text-white' : 'bg-stone-100 text-stone-600'
          }`}
        >
          {isRoot ? 'Root' : 'Branch'}
        </span>
        {explored && (
          <span className="rounded-full bg-leaf px-1.5 py-0.5 text-[10px] font-semibold text-moss">
            Explored
          </span>
        )}
      </div>

      <h3 className="mt-1.5 text-sm font-semibold leading-snug text-ink">
        {node.title}
      </h3>
      {node.hook && (
        <p className="mt-1 line-clamp-2 text-xs leading-snug text-stone-600">
          {node.hook}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[11px] text-stone-500">
          {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}
        </span>
        {!isRoot && (
          <button
            type="button"
            disabled
            title="Branch expansion arrives in Phase 3"
            onClick={(event) => event.stopPropagation()}
            className="rounded-md border border-stone-200 px-2 py-0.5 text-[11px] font-medium text-stone-400"
          >
            Explore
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
