import { useEffect, useMemo, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react'
import dagre from 'dagre'
import '@xyflow/react/dist/style.css'
import type { NodeRecord, SourceRecord } from '../types'
import MindMapNode, { type MindMapFlowNode } from './MindMapNode'

const NODE_WIDTH = 240
const ROOT_HEIGHT = 140
const BRANCH_HEIGHT = 132

const nodeTypes = { mindMapNode: MindMapNode } as NodeTypes

export interface FocusRequest {
  nodeIds: string[]
  version: number
}

interface MindMapCanvasProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNodeId: string | null
  expandingNodeId?: string | null
  newNodeIds?: string[]
  actionsDisabled?: boolean
  focusRequest?: FocusRequest | null
  onSelectNode: (nodeId: string) => void
  onClearSelection: () => void
  onExplore?: (nodeId: string) => void
}

function layoutNodes(
  nodes: NodeRecord[],
  sourceCounts: Map<string, number>,
  selectedNodeId: string | null,
  expandingNodeId: string | null,
  newNodeIds: Set<string>,
  actionsDisabled: boolean,
  onSelectNode: (nodeId: string) => void,
  onExplore: (nodeId: string) => void,
): MindMapFlowNode[] {
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({
    rankdir: 'LR',
    nodesep: 36,
    ranksep: 120,
    marginx: 24,
    marginy: 24,
  })

  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const node of nodes) {
    graph.setNode(node.id, {
      width: NODE_WIDTH,
      height: node.depth === 0 ? ROOT_HEIGHT : BRANCH_HEIGHT,
    })
  }
  for (const node of nodes) {
    if (node.parent_id && nodeIds.has(node.parent_id)) {
      graph.setEdge(node.parent_id, node.id)
    }
  }
  dagre.layout(graph)

  return nodes.map((node) => {
    const position = graph.node(node.id)
    const height = node.depth === 0 ? ROOT_HEIGHT : BRANCH_HEIGHT
    return {
      id: node.id,
      type: 'mindMapNode',
      position: {
        x: (position?.x ?? 0) - NODE_WIDTH / 2,
        y: (position?.y ?? 0) - height / 2,
      },
      data: {
        node,
        sourceCount: sourceCounts.get(node.id) ?? 0,
        selected: node.id === selectedNodeId,
        expanding: node.id === expandingNodeId,
        isNew: newNodeIds.has(node.id),
        actionsDisabled,
        onSelect: onSelectNode,
        onExplore,
      },
      style: { width: NODE_WIDTH },
      draggable: false,
      selectable: false,
      connectable: false,
    }
  })
}

export default function MindMapCanvas({
  nodes,
  sources,
  selectedNodeId,
  expandingNodeId = null,
  newNodeIds = [],
  actionsDisabled = false,
  focusRequest = null,
  onSelectNode,
  onClearSelection,
  onExplore = () => {},
}: MindMapCanvasProps) {
  const [flowInstance, setFlowInstance] =
    useState<ReactFlowInstance<MindMapFlowNode, Edge> | null>(null)

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const source of sources) {
      if (!source.node_id) {
        continue
      }
      counts.set(source.node_id, (counts.get(source.node_id) ?? 0) + 1)
    }
    return counts
  }, [sources])

  const newNodeSet = useMemo(() => new Set(newNodeIds), [newNodeIds])

  const flowNodes = useMemo(
    () =>
      layoutNodes(
        nodes,
        sourceCounts,
        selectedNodeId,
        expandingNodeId,
        newNodeSet,
        actionsDisabled,
        onSelectNode,
        onExplore,
      ),
    [
      nodes,
      sourceCounts,
      selectedNodeId,
      expandingNodeId,
      newNodeSet,
      actionsDisabled,
      onSelectNode,
      onExplore,
    ],
  )

  const flowEdges = useMemo<Edge[]>(() => {
    const nodeIds = new Set(nodes.map((node) => node.id))
    return nodes
      .filter((node) => node.parent_id && nodeIds.has(node.parent_id))
      .map((node) => {
        const highlighted =
          selectedNodeId !== null &&
          (node.id === selectedNodeId || node.parent_id === selectedNodeId)
        return {
          id: `${node.parent_id}-${node.id}`,
          source: node.parent_id as string,
          target: node.id,
          type: 'smoothstep',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: highlighted ? '#2f5d3a' : '#a8a29e',
          },
          style: {
            stroke: highlighted ? '#2f5d3a' : '#a8a29e',
            strokeWidth: highlighted ? 2 : 1.5,
          },
        }
      })
  }, [nodes, selectedNodeId])

  useEffect(() => {
    if (!flowInstance || !focusRequest) {
      return
    }
    const existingIds = new Set(nodes.map((node) => node.id))
    const targetIds = focusRequest.nodeIds.filter((id) => existingIds.has(id))
    if (targetIds.length === 0) {
      return
    }
    const timer = window.setTimeout(() => {
      try {
        void flowInstance.fitView({
          nodes: targetIds.map((id) => ({ id })),
          padding: 0.3,
          duration: 400,
        })
      } catch {
        // fitView is best-effort in environments without layout dimensions.
      }
    }, 50)
    return () => window.clearTimeout(timer)
  }, [flowInstance, focusRequest, nodes])

  return (
    <div
      className="h-[420px] w-full overflow-hidden rounded-2xl border border-stone-200 bg-stone-50 shadow-sm sm:h-[560px]"
      data-testid="mind-map-canvas"
      aria-label="Mind map"
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.25}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        onlyRenderVisibleElements
        panOnScroll
        onInit={(instance) => setFlowInstance(instance)}
        onPaneClick={onClearSelection}
        onNodeClick={(_, node) => onSelectNode(node.id)}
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
            const data = node.data as { node?: NodeRecord } | undefined
            return data?.node?.depth === 0 ? '#2f5d3a' : '#a8a29e'
          }}
        />
      </ReactFlow>
    </div>
  )
}
