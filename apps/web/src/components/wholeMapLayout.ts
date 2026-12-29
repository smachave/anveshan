import dagre from 'dagre'
import type { NodeRecord } from '../types'

export const WHOLE_NODE_WIDTH = 184
export const WHOLE_NODE_MIN_HEIGHT = 72

export interface WholeMapPosition {
  x: number
  y: number
  width: number
  height: number
}

function getNodeHeight(
  nodeId: string,
  heights: ReadonlyMap<string, number>,
): number {
  const measured = heights.get(nodeId)
  if (measured === undefined || !Number.isFinite(measured)) {
    return WHOLE_NODE_MIN_HEIGHT
  }
  return Math.max(WHOLE_NODE_MIN_HEIGHT, measured)
}

export function layoutWholeMap(
  nodes: NodeRecord[],
  heights: ReadonlyMap<string, number> = new Map(),
): Map<string, WholeMapPosition> {
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({
    rankdir: 'LR',
    nodesep: 24,
    ranksep: 80,
    marginx: 24,
    marginy: 24,
  })

  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const node of nodes) {
    graph.setNode(node.id, {
      width: WHOLE_NODE_WIDTH,
      height: getNodeHeight(node.id, heights),
    })
  }
  for (const node of nodes) {
    if (node.parent_id && nodeIds.has(node.parent_id)) {
      graph.setEdge(node.parent_id, node.id)
    }
  }
  dagre.layout(graph)

  const positions = new Map<string, WholeMapPosition>()
  for (const node of nodes) {
    const position = graph.node(node.id)
    const height = getNodeHeight(node.id, heights)
    positions.set(node.id, {
      x: (position?.x ?? 0) - WHOLE_NODE_WIDTH / 2,
      y: (position?.y ?? 0) - height / 2,
      width: WHOLE_NODE_WIDTH,
      height,
    })
  }
  return positions
}
