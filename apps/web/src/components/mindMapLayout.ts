import type { NodeRecord } from '../types'

export const MAX_DEPTH = 5

export const FOCUS_CENTER_WIDTH = 260
export const FOCUS_CENTER_HEIGHT = 152
export const FOCUS_CHILD_WIDTH = 200
export const FOCUS_CHILD_HEIGHT = 108
export const FOCUS_RADIUS = 268

export interface FocusView {
  focus: NodeRecord
  parent: NodeRecord | null
  children: NodeRecord[]
  breadcrumb: NodeRecord[]
  selectedId: string
}

export interface Point {
  x: number
  y: number
}

export function sortNodes(nodes: NodeRecord[]): NodeRecord[] {
  return [...nodes].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.created_at.localeCompare(b.created_at) ||
      a.title.localeCompare(b.title) ||
      a.id.localeCompare(b.id),
  )
}

export function getRootNode(nodes: NodeRecord[]): NodeRecord | null {
  const roots = sortNodes(nodes.filter((node) => node.depth === 0))
  return roots[0] ?? sortNodes(nodes)[0] ?? null
}

export function getBreadcrumb(
  nodes: NodeRecord[],
  nodeId: string,
): NodeRecord[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const path: NodeRecord[] = []
  const visited = new Set<string>()
  let current = byId.get(nodeId)
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    path.push(current)
    current = current.parent_id ? byId.get(current.parent_id) : undefined
  }
  return path.reverse()
}

export function getFocusFitKey(focusView: FocusView): string {
  return `${focusView.focus.id}:${focusView.children
    .map((child) => child.id)
    .join(',')}`
}

export function getFocusView(
  nodes: NodeRecord[],
  focusedNodeId: string | null,
): FocusView | null {
  const root = getRootNode(nodes)
  if (!root) {
    return null
  }
  const requested =
    (focusedNodeId
      ? nodes.find((node) => node.id === focusedNodeId)
      : undefined) ?? root
  const requestedParent = requested.parent_id
    ? nodes.find((node) => node.id === requested.parent_id) ?? null
    : null
  const requestedChildren = sortNodes(
    nodes.filter((node) => node.parent_id === requested.id),
  )
  // A leaf is shown inside its parent's focus view rather than isolated in the
  // center. Root-only and orphan leaves have no parent view to fall back to.
  const focus =
    requestedChildren.length === 0 &&
    requestedParent &&
    requestedParent.id !== requested.id
      ? requestedParent
      : requested
  const parent = focus.parent_id
    ? nodes.find((node) => node.id === focus.parent_id) ?? null
    : null
  const children = sortNodes(
    nodes.filter((node) => node.parent_id === focus.id),
  )
  const selectedId =
    requested.id === focus.id ||
    children.some((child) => child.id === requested.id)
      ? requested.id
      : focus.id
  return {
    focus,
    parent,
    children,
    breadcrumb: getBreadcrumb(nodes, focus.id),
    selectedId,
  }
}

/**
 * Returns top-left positions for child cards around a center card placed at
 * (0, 0). One child sits to the right, two sit left/right, and three or more
 * are distributed clockwise from the top.
 */
export function getRadialPositions(count: number): Point[] {
  const centerX = FOCUS_CENTER_WIDTH / 2
  const centerY = FOCUS_CENTER_HEIGHT / 2
  return Array.from({ length: count }, (_, index) => {
    let angleDegrees: number
    if (count === 1) {
      angleDegrees = 0
    } else if (count === 2) {
      angleDegrees = index === 0 ? 0 : 180
    } else {
      angleDegrees = -90 + (360 / count) * index
    }
    const angle = (angleDegrees * Math.PI) / 180
    return {
      x:
        centerX +
        Math.cos(angle) * FOCUS_RADIUS -
        FOCUS_CHILD_WIDTH / 2,
      y:
        centerY +
        Math.sin(angle) * FOCUS_RADIUS -
        FOCUS_CHILD_HEIGHT / 2,
    }
  })
}

export function getLeafStatus(
  focus: NodeRecord,
  children: NodeRecord[],
  expanding: boolean,
): string | null {
  if (children.length > 0) {
    return null
  }
  if (expanding) {
    return 'Researching… new branches will appear here.'
  }
  if (focus.depth >= MAX_DEPTH) {
    return 'Deepest level reached — ask a follow-up in the guide.'
  }
  return 'No branches yet — use Explore to grow this branch.'
}
