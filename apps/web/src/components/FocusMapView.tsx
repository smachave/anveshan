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
import FitViewOnChange from './FitViewOnChange'
import {
  FOCUS_CENTER_HEIGHT,
  FOCUS_CENTER_WIDTH,
  FOCUS_CHILD_HEIGHT,
  FOCUS_CHILD_WIDTH,
  getLeafStatus,
  getRadialPositions,
  type FocusView,
} from './mindMapLayout'
import MindMapNode, { type MindMapFlowNode } from './MindMapNode'

const nodeTypes = { mindMapNode: MindMapNode } as NodeTypes

interface FocusMapViewProps {
  focusView: FocusView
  sources: SourceRecord[]
  expandingNodeId: string | null
  newNodeIds: string[]
  actionsDisabled: boolean
  onFocusNode: (nodeId: string) => void
  onOverview: () => void
  onExplore: (nodeId: string) => void
}

export default function FocusMapView({
  focusView,
  sources,
  expandingNodeId,
  newNodeIds,
  actionsDisabled,
  onFocusNode,
  onOverview,
  onExplore,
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
    const { focus, children, selectedId } = focusView
    const positions = getRadialPositions(children.length)
    const centerNode: MindMapFlowNode = {
      id: focus.id,
      type: 'mindMapNode',
      position: { x: 0, y: 0 },
      data: {
        node: focus,
        sourceCount: sourceCounts.get(focus.id) ?? 0,
        variant: 'center',
        selected: focus.id === selectedId,
        expanding: focus.id === expandingNodeId,
        isNew: newNodeSet.has(focus.id),
        actionsDisabled,
        onSelect: onFocusNode,
        onExplore,
      },
      style: { width: FOCUS_CENTER_WIDTH, height: FOCUS_CENTER_HEIGHT },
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
        selected: child.id === selectedId,
        expanding: child.id === expandingNodeId,
        isNew: newNodeSet.has(child.id),
        actionsDisabled,
        onSelect: onFocusNode,
        onExplore,
      },
      style: { width: FOCUS_CHILD_WIDTH, height: FOCUS_CHILD_HEIGHT },
      draggable: false,
      selectable: false,
      connectable: false,
    }))
    return [centerNode, ...childNodes]
  }, [
    focusView,
    sourceCounts,
    expandingNodeId,
    newNodeSet,
    actionsDisabled,
    onFocusNode,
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

  const fitKey = `${focusView.focus.id}:${focusView.children
    .map((child) => child.id)
    .join(',')}`

  const leafStatus = getLeafStatus(
    focusView.focus,
    focusView.children,
    focusView.focus.id === expandingNodeId,
  )

  return (
    <ReactFlowProvider>
      <div className="relative h-[420px] w-full sm:h-[560px]">
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 24, maxZoom: 1.05 }}
          minZoom={0.35}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          panOnScroll
          // React Flow v13 disables node pointer events unless a node handler
          // is present; NodeCard handles the actual click and stops propagation.
          onNodeClick={() => {}}
          onPaneClick={onOverview}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="#d6d3d1"
          />
          <Controls showInteractive={false} />
          <FitViewOnChange fitKey={fitKey} padding={24} maxZoom={1.05} />
        </ReactFlow>
        {leafStatus && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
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
