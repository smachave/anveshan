import { describe, expect, it } from 'vitest'
import type { NodeRecord } from '../types'
import { layoutWholeMap } from './wholeMapLayout'

function makeNode(
  id: string,
  depth: number,
  parentId: string | null,
): NodeRecord {
  return {
    id,
    workspace_id: 'ws-1',
    parent_id: parentId,
    title: id,
    title_normalized: id,
    hook: '',
    summary: null,
    explanation: null,
    key_points: [],
    suggested_questions: [],
    depth,
    sort_order: 0,
    origin: depth === 0 ? 'root' : 'web',
    explored_at: null,
    created_by_job_id: 'job-1',
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
  }
}

describe('layoutWholeMap', () => {
  it('positions every node and places children to the right of parents', () => {
    const nodes = [
      makeNode('root', 0, null),
      makeNode('a', 1, 'root'),
      makeNode('b', 1, 'root'),
      makeNode('a1', 2, 'a'),
    ]

    const positions = layoutWholeMap(nodes)

    expect(positions.size).toBe(4)
    for (const node of nodes) {
      const position = positions.get(node.id)
      expect(position).toBeDefined()
      expect(Number.isFinite(position?.x)).toBe(true)
      expect(Number.isFinite(position?.y)).toBe(true)
    }
    expect(positions.get('a')!.x).toBeGreaterThan(positions.get('root')!.x)
    expect(positions.get('a1')!.x).toBeGreaterThan(positions.get('a')!.x)
  })
})
