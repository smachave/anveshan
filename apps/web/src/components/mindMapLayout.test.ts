import { describe, expect, it } from 'vitest'
import type { NodeRecord } from '../types'
import {
  getBreadcrumb,
  getFocusFitKey,
  getFocusView,
  getLeafStatus,
  getRadialPositions,
  type Point,
} from './mindMapLayout'
import { NODE_CARD_SIZES } from './NodeCard'

function makeNode(
  id: string,
  title: string,
  depth: number,
  parentId: string | null,
  sortOrder = 0,
): NodeRecord {
  return {
    id,
    workspace_id: 'ws-1',
    parent_id: parentId,
    title,
    title_normalized: title.toLowerCase(),
    hook: `${title} hook`,
    summary: null,
    explanation: null,
    key_points: [],
    suggested_questions: [],
    depth,
    sort_order: sortOrder,
    origin: depth === 0 ? 'root' : 'web',
    explored_at: null,
    created_by_job_id: 'job-1',
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
  }
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

describe('mindMapLayout', () => {
  const root = makeNode('root', 'Photosynthesis', 0, null)
  const branchB = makeNode('branch-b', 'Calvin Cycle', 1, 'root', 1)
  const branchA = makeNode('branch-a', 'Light Reactions', 1, 'root', 0)
  const child = makeNode('child', 'Photosystem II', 2, 'branch-a', 0)
  const nodes = [root, branchB, branchA, child]

  it('focuses the root by default and sorts its direct children', () => {
    const view = getFocusView(nodes, null)

    expect(view?.focus.id).toBe('root')
    expect(view?.parent).toBeNull()
    expect(view?.children.map((node) => node.id)).toEqual([
      'branch-a',
      'branch-b',
    ])
    expect(view?.breadcrumb.map((node) => node.id)).toEqual(['root'])
    expect(view?.selectedId).toBe('root')
  })

  it('returns only the focused node, its parent, and its direct children', () => {
    const view = getFocusView(nodes, 'branch-a')

    expect(view?.focus.id).toBe('branch-a')
    expect(view?.parent?.id).toBe('root')
    expect(view?.children.map((node) => node.id)).toEqual(['child'])
    expect(view?.breadcrumb.map((node) => node.id)).toEqual([
      'root',
      'branch-a',
    ])
    expect(view?.selectedId).toBe('branch-a')
  })

  it('shows a leaf inside its parent view instead of isolating it', () => {
    const view = getFocusView(nodes, 'child')

    expect(view?.focus.id).toBe('branch-a')
    expect(view?.parent?.id).toBe('root')
    expect(view?.children.map((node) => node.id)).toEqual(['child'])
    expect(view?.breadcrumb.map((node) => node.id)).toEqual([
      'root',
      'branch-a',
    ])
    expect(view?.selectedId).toBe('child')
  })

  it('keeps a root-only leaf focused because it has no parent view', () => {
    const view = getFocusView([root], 'root')

    expect(view?.focus.id).toBe('root')
    expect(view?.parent).toBeNull()
    expect(view?.children).toEqual([])
    expect(view?.selectedId).toBe('root')
  })

  it('keeps an orphan leaf focused when its parent is missing', () => {
    const orphan = makeNode('orphan', 'Orphan', 2, 'missing-parent')
    const view = getFocusView([root, orphan], 'orphan')

    expect(view?.focus.id).toBe('orphan')
    expect(view?.parent).toBeNull()
    expect(view?.selectedId).toBe('orphan')
  })

  it('falls back to the root when the focused node is missing', () => {
    const view = getFocusView(nodes, 'missing')

    expect(view?.focus.id).toBe('root')
    expect(view?.selectedId).toBe('root')
  })

  it('builds the fit key from the effective focus and ordered children', () => {
    const rootView = getFocusView(nodes, null)
    const branchView = getFocusView(nodes, 'branch-a')
    const leafView = getFocusView(nodes, 'child')

    expect(rootView && getFocusFitKey(rootView)).toBe(
      'root:branch-a,branch-b',
    )
    expect(branchView && getFocusFitKey(branchView)).toBe('branch-a:child')
    expect(leafView && getFocusFitKey(leafView)).toBe('branch-a:child')
  })

  it('keeps the fit key stable when only the selected leaf changes', () => {
    const parentSelected = getFocusView(nodes, 'branch-a')
    const leafSelected = getFocusView(nodes, 'child')

    expect(parentSelected?.selectedId).toBe('branch-a')
    expect(leafSelected?.selectedId).toBe('child')
    expect(parentSelected && getFocusFitKey(parentSelected)).toBe(
      leafSelected && getFocusFitKey(leafSelected),
    )
  })

  it('builds a breadcrumb and stops on a parent cycle', () => {
    const cyclic = [
      makeNode('a', 'A', 1, 'b'),
      makeNode('b', 'B', 1, 'a'),
    ]

    expect(getBreadcrumb(cyclic, 'a').map((node) => node.id)).toEqual([
      'b',
      'a',
    ])
  })

  it('places up to six children around the center without overlap', () => {
    // Worst-case card heights with the 4-line title/hook clamps; positions are
    // card centers because focus nodes use nodeOrigin [0.5, 0.5].
    const centerHeight = 220
    const childHeight = 210
    const center = {
      x: -NODE_CARD_SIZES.center.width / 2,
      y: -centerHeight / 2,
      width: NODE_CARD_SIZES.center.width,
      height: centerHeight,
    }

    for (let count = 1; count <= 6; count += 1) {
      const positions = getRadialPositions(count)
      const boxes = positions.map((position: Point) => ({
        x: position.x - NODE_CARD_SIZES.child.width / 2,
        y: position.y - childHeight / 2,
        width: NODE_CARD_SIZES.child.width,
        height: childHeight,
      }))

      expect(boxes).toHaveLength(count)
      for (const box of boxes) {
        expect(overlaps(center, box)).toBe(false)
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          expect(overlaps(boxes[i], boxes[j])).toBe(false)
        }
      }
    }
  })

  it('returns leaf status only when there are no children', () => {
    expect(getLeafStatus(root, [branchA], false)).toBeNull()
    expect(getLeafStatus(branchA, [], true)).toContain('Researching')
    expect(getLeafStatus(branchA, [], false)).toContain('No branches yet')
    expect(
      getLeafStatus(makeNode('deep', 'Deep', 5, 'branch-a'), [], false),
    ).toContain('Deepest level reached')
  })
})
