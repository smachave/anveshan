import { useCallback, useMemo, useState } from 'react'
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
import FitViewOnChange, { type FitPadding } from './FitViewOnChange'
import MindMapNode, { type MindMapFlowNode } from './MindMapNode'
import OverviewNodeMeasurer from './OverviewNodeMeasurer'
import {
  layoutWholeMap,
  WHOLE_NODE_MIN_HEIGHT,
  WHOLE_NODE_WIDTH,
} from './wholeMapLayout'

const nodeTypes = { mindMapNode: MindMapNode } as NodeTypes

interface WholeMapViewProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNodeId: string | null
  expandingNodeId: string | null
  newNodeIds: string[]
  actionsDisabled: boolean
  onSelectNode: (nodeId: string) => void
  onPaneClick: () => void
  fitKey: string
  fitPadding: FitPadding
}

export default function WholeMapView({
  nodes,
  sources,
  selectedNodeId,
  expandingNodeId,
  newNodeIds,
  actionsDisabled,
  onSelectNode,
  onPaneClick,
  fitKey,
  fitPadding,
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
  const [nodeHeights, setNodeHeights] = useState<
    ReadonlyMap<string, number>
  >(() => new Map())

  const handleNodeHeights = useCallback(
    (next: ReadonlyMap<string, number>) => {
      setNodeHeights((previous) => {
        if (previous.size === next.size) {
          let unchanged = true
          for (const [nodeId, height] of next) {
            if (previous.get(nodeId) !== height) {
              unchanged = false
              break
            }
          }
          if (unchanged) {
            return previous
          }
        }
        return new Map(next)
      })
    },
    [],
  )

  const flowNodes = useMemo<MindMapFlowNode[]>(() => {
    const positions = layoutWholeMap(nodes, nodeHeights)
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
          selected: node.id === selectedNodeId,
          expanding: node.id === expandingNodeId,
          isNew: newNodeSet.has(node.id),
          actionsDisabled,
          onSelect: onSelectNode,
          onExplore: () => {},
        },
        style: {
          width: position?.width ?? WHOLE_NODE_WIDTH,
          height: position?.height ?? WHOLE_NODE_MIN_HEIGHT,
        },
        draggable: false,
        selectable: false,
        connectable: false,
      }
    })
  }, [
    nodes,
    nodeHeights,
    selectedNodeId,
    sourceCounts,
    expandingNodeId,
    newNodeSet,
    actionsDisabled,
    onSelectNode,
  ])

  const flowEdges = useMemo<Edge[]>(() => {
    const nodeIds = new Set(nodes.map((node) => node.id))
    return nodes
      .filter((node) => node.parent_id && nodeIds.has(node.parent_id))
      .map((node) => {
        const highlighted =
          node.id === selectedNodeId || node.parent_id === selectedNodeId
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
  }, [nodes, selectedNodeId, expandingNodeId])

  const measuredHeightKey = nodes
    .map((node) => nodeHeights.get(node.id) ?? WHOLE_NODE_MIN_HEIGHT)
    .join(',')

  return (
    <ReactFlowProvider>
      <div
        className="relative h-full w-full"
        data-testid="whole-map-view"
      >
        <OverviewNodeMeasurer
          nodes={nodes}
          sourceCounts={sourceCounts}
          onMeasure={handleNodeHeights}
        />
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: fitPadding, maxZoom: 1 }}
          minZoom={0.05}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          onlyRenderVisibleElements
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
          <MiniMap
            position="bottom-left"
            style={{ left: 56, bottom: 16, width: 140, height: 90 }}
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
          <FitViewOnChange
            fitKey={`${fitKey}:${measuredHeightKey}`}
            padding={fitPadding}
            maxZoom={1}
          />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  )
}
