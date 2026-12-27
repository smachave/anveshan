import { useMemo } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { NodeRecord, SourceRecord } from '../types'
import FitViewOnChange from './FitViewOnChange'
import type { FocusView } from './mindMapLayout'
import MindMapNode, { type MindMapFlowNode } from './MindMapNode'
import {
  layoutWholeMap,
  WHOLE_NODE_HEIGHT,
  WHOLE_NODE_WIDTH,
} from './wholeMapLayout'

const nodeTypes = { mindMapNode: MindMapNode } as NodeTypes

interface WholeMapViewProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  focusView: FocusView | null
  expandingNodeId: string | null
  newNodeIds: string[]
  actionsDisabled: boolean
  onFocusNode: (nodeId: string) => void
  onOverview: () => void
}

export default function WholeMapView({
  nodes,
  sources,
  focusView,
  expandingNodeId,
  newNodeIds,
  actionsDisabled,
  onFocusNode,
  onOverview,
}: WholeMapViewProps) {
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
  const pathIds = useMemo(() => {
    const ids = new Set(focusView?.breadcrumb.map((node) => node.id) ?? [])
    if (focusView) {
      ids.add(focusView.selectedId)
    }
    return ids
  }, [focusView])

  const flowNodes = useMemo<MindMapFlowNode[]>(() => {
    const positions = layoutWholeMap(nodes)
    return nodes.map((node) => {
      const position = positions.get(node.id)
      return {
        id: node.id,
        type: 'mindMapNode',
        position: { x: position?.x ?? 0, y: position?.y ?? 0 },
        data: {
          node,
          sourceCount: sourceCounts.get(node.id) ?? 0,
          variant: 'overview',
          selected: pathIds.has(node.id),
          expanding: node.id === expandingNodeId,
          isNew: newNodeSet.has(node.id),
          actionsDisabled,
          onSelect: onFocusNode,
          onExplore: () => {},
        },
        style: { width: WHOLE_NODE_WIDTH, height: WHOLE_NODE_HEIGHT },
        draggable: false,
        selectable: false,
        connectable: false,
      }
    })
  }, [
    nodes,
    sourceCounts,
    pathIds,
    expandingNodeId,
    newNodeSet,
    actionsDisabled,
    onFocusNode,
  ])

  const flowEdges = useMemo<Edge[]>(() => {
    const nodeIds = new Set(nodes.map((node) => node.id))
    return nodes
      .filter((node) => node.parent_id && nodeIds.has(node.parent_id))
      .map((node) => {
        const highlighted =
          pathIds.has(node.id) && pathIds.has(node.parent_id as string)
        return {
          id: `${node.parent_id}-${node.id}`,
          source: node.parent_id as string,
          target: node.id,
          type: 'smoothstep',
          animated: node.id === expandingNodeId,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: highlighted ? '#2f5d3a' : '#a8a29e',
          },
          style: {
            stroke: highlighted ? '#2f5d3a' : '#a8a29e',
            strokeWidth: highlighted ? 2 : 1.5,
          },
        }
      })
  }, [nodes, pathIds, expandingNodeId])

  const fitKey = nodes.map((node) => node.id).join(',')

  return (
    <ReactFlowProvider>
      <div
        className="relative h-[420px] w-full sm:h-[560px]"
        data-testid="whole-map-view"
      >
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 16, maxZoom: 1 }}
          minZoom={0.05}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          onlyRenderVisibleElements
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
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              const data = node.data as
                | { selected?: boolean; node?: NodeRecord }
                | undefined
              if (data?.selected) {
                return '#2f5d3a'
              }
              return data?.node?.depth === 0 ? '#2f5d3a' : '#a8a29e'
            }}
          />
          <FitViewOnChange fitKey={fitKey} padding={16} maxZoom={1} />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  )
}
