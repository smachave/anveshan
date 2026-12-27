import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { NodeRecord } from '../types'
import NodeCard, { type NodeCardVariant } from './NodeCard'

export interface MindMapNodeData extends Record<string, unknown> {
  node: NodeRecord
  sourceCount: number
  variant: NodeCardVariant
  selected: boolean
  expanding: boolean
  isNew: boolean
  actionsDisabled: boolean
  onSelect: (nodeId: string) => void
  onExplore: (nodeId: string) => void
}

export type MindMapFlowNode = Node<MindMapNodeData, 'mindMapNode'>

const centerHandleStyle = {
  top: '50%',
  left: '50%',
  right: 'auto',
  bottom: 'auto',
  transform: 'translate(-50%, -50%)',
  width: 1,
  height: 1,
  minWidth: 1,
  minHeight: 1,
  border: 0,
  background: 'transparent',
  opacity: 0,
  pointerEvents: 'none' as const,
}

export default function MindMapNode({ data }: NodeProps<MindMapFlowNode>) {
  const {
    node,
    sourceCount,
    variant,
    selected,
    expanding,
    isNew,
    actionsDisabled,
    onSelect,
    onExplore,
  } = data
  const isOverview = variant === 'overview'

  return (
    <div className="mindmap-node-shell relative">
      {isOverview ? (
        <>
          <Handle
            type="target"
            position={Position.Left}
            isConnectable={false}
            className="!h-2 !w-2 !border-0 !bg-stone-400"
          />
          <NodeCard
            node={node}
            sourceCount={sourceCount}
            variant={variant}
            selected={selected}
            expanding={expanding}
            isNew={isNew}
            actionsDisabled={actionsDisabled}
            onSelect={onSelect}
            onExplore={onExplore}
          />
          <Handle
            type="source"
            position={Position.Right}
            isConnectable={false}
            className="!h-2 !w-2 !border-0 !bg-stone-400"
          />
        </>
      ) : (
        <>
          <Handle
            type="target"
            position={Position.Top}
            isConnectable={false}
            style={centerHandleStyle}
          />
          <NodeCard
            node={node}
            sourceCount={sourceCount}
            variant={variant}
            selected={selected}
            expanding={expanding}
            isNew={isNew}
            actionsDisabled={actionsDisabled}
            onSelect={onSelect}
            onExplore={onExplore}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            isConnectable={false}
            style={centerHandleStyle}
          />
        </>
      )}
    </div>
  )
}
