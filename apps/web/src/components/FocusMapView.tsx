import { useMemo } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { SourceRecord } from '../types'
import FitViewOnChange, { type FitPadding } from './FitViewOnChange'
import {
  getLeafStatus,
  getRadialPositions,
  type FocusView,
} from './mindMapLayout'
import MindMapNode, { type MindMapFlowNode } from './MindMapNode'
import { NODE_CARD_SIZES } from './NodeCard'

const nodeTypes = { mindMapNode: MindMapNode } as NodeTypes

interface FocusMapViewProps {
  focusView: FocusView
  selectedNodeId: string | null
  sources: SourceRecord[]
  expandingNodeId: string | null
  newNodeIds: string[]
  actionsDisabled: boolean
  onSelectNode: (nodeId: string) => void
  onPaneClick: () => void
  onExplore: (nodeId: string) => void
  fitKey: string
  fitPadding: FitPadding
  panelInset: number
}

export default function FocusMapView({
  focusView,
  selectedNodeId,
  sources,
  expandingNodeId,
  newNodeIds,
  actionsDisabled,
  onSelectNode,
  onPaneClick,
  onExplore,
  fitKey,
  fitPadding,
  panelInset,
}: FocusMapViewProps) {
  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const source of sources) {
      if (source.node_id) {
        counts.set(source.node_id, (counts.get(source.node_id) ?? 0) + 1)
      }
    }
    return counts
  }, [sources])

  const newNodeSet = useMemo(() => new Set(newNodeIds), [newNodeIds])

  const flowNodes = useMemo<MindMapFlowNode[]>(() => {
    const { focus, children } = focusView
    const positions = getRadialPositions(children.length)
    const centerNode: MindMapFlowNode = {
      id: focus.id,
      type: 'mindMapNode',
      position: { x: 0, y: 0 },
      data: {
        node: focus,
        sourceCount: sourceCounts.get(focus.id) ?? 0,
        variant: 'center',
        selected: focus.id === selectedNodeId,
        expanding: focus.id === expandingNodeId,
        isNew: newNodeSet.has(focus.id),
        actionsDisabled,
        onSelect: onSelectNode,
        onExplore,
      },
      style: { width: NODE_CARD_SIZES.center.width },
      draggable: false,
      selectable: false,
      connectable: false,
    }
    const childNodes = children.map<MindMapFlowNode>((child, index) => ({
      id: child.id,
      type: 'mindMapNode',
      position: positions[index],
      data: {
        node: child,
        sourceCount: sourceCounts.get(child.id) ?? 0,
        variant: 'child',
        selected: child.id === selectedNodeId,
        expanding: child.id === expandingNodeId,
        isNew: newNodeSet.has(child.id),
        actionsDisabled,
        onSelect: onSelectNode,
        onExplore,
      },
      style: { width: NODE_CARD_SIZES.child.width },
      draggable: false,
      selectable: false,
      connectable: false,
    }))
    return [centerNode, ...childNodes]
  }, [
    focusView,
    selectedNodeId,
    sourceCounts,
    expandingNodeId,
    newNodeSet,
    actionsDisabled,
    onSelectNode,
    onExplore,
  ])

  const flowEdges = useMemo<Edge[]>(() => {
    const { focus, children } = focusView
    return children.map((child) => {
      const highlighted =
        child.id === expandingNodeId || newNodeSet.has(child.id)
      return {
        id: `${focus.id}-${child.id}`,
        source: focus.id,
        target: child.id,
        type: 'straight',
        animated: child.id === expandingNodeId,
        style: {
          stroke: highlighted ? '#2f5d3a' : '#a8a29e',
          strokeWidth: highlighted ? 2 : 1.5,
        },
      }
    })
  }, [focusView, expandingNodeId, newNodeSet])

  const leafStatus = getLeafStatus(
    focusView.focus,
    focusView.children,
    focusView.focus.id === expandingNodeId,
  )

  return (
    <ReactFlowProvider>
      <div className="focus-map-view relative h-full w-full">
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          nodeOrigin={[0.5, 0.5]}
          fitView
          fitViewOptions={{ padding: fitPadding, maxZoom: 1.05 }}
          minZoom={0.35}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnScroll
          panOnDrag
          panOnScroll={false}
          // React Flow v13 disables node pointer events unless a node handler
          // is present; NodeCard handles the actual click and stops propagation.
          onNodeClick={() => {}}
          onPaneClick={onPaneClick}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="#d6d3d1"
          />
          <Controls position="bottom-left" showInteractive={false} />
          <FitViewOnChange fitKey={fitKey} padding={fitPadding} maxZoom={1.05} />
        </ReactFlow>
        {leafStatus && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4"
            style={{ right: panelInset }}
          >
            <p
              data-testid="mindmap-leaf-status"
              className="rounded-full border border-stone-200 bg-white/95 px-3 py-1.5 text-center text-xs font-medium text-stone-600 shadow-sm"
            >
              {leafStatus}
            </p>
          </div>
        )}
      </div>
    </ReactFlowProvider>
  )
}
