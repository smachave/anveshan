import { describe, expect, it } from 'vitest'
import type { NodeRecord } from '../types'
import { buildDigestSpeech, getDigestSummary } from './branchDigestHelpers'

function makeNode(overrides: Partial<NodeRecord> = {}): NodeRecord {
  return {
    id: 'node-1',
    workspace_id: 'ws-1',
    parent_id: 'node-root',
    title: 'Light Reactions',
    title_normalized: 'light reactions',
    hook: 'Capturing sunlight in the thylakoid.',
    summary: null,
    explanation: null,
    key_points: [],
    suggested_questions: [],
    depth: 1,
    sort_order: 0,
    origin: 'web',
    explored_at: null,
    created_by_job_id: 'job-1',
    created_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

describe('branchDigestHelpers', () => {
  it('falls back to the hook when a node has no summary', () => {
    const node = makeNode({ hook: 'A short hook.' })
    expect(getDigestSummary(node)).toBe('A short hook.')
    expect(
      getDigestSummary(makeNode({ summary: '  A short summary.  ' })),
    ).toBe('A short summary.')
  })

  it('joins hook, summary, and key points as sentences', () => {
    const node = makeNode({
      hook: 'Capturing sunlight',
      summary: 'Light reactions happen in the thylakoid.',
      key_points: ['Captures sunlight', 'Produces ATP.'],
    })
    expect(buildDigestSpeech(node)).toBe(
      'Capturing sunlight. Light reactions happen in the thylakoid. Captures sunlight. Produces ATP.',
    )
  })

  it('omits empty parts from the digest speech', () => {
    const node = makeNode({ hook: 'Only a hook', summary: null, key_points: [] })
    expect(buildDigestSpeech(node)).toBe('Only a hook.')
  })

  it('strips inline citation markers from digest speech', () => {
    const node = makeNode({
      hook: 'Capturing sunlight [cite:source-1]',
      summary: 'Light reactions happen in the thylakoid [cite:source-2].',
      key_points: ['Produces ATP [cite:source-2]'],
    })
    expect(buildDigestSpeech(node)).toBe(
      'Capturing sunlight. Light reactions happen in the thylakoid. Produces ATP.',
    )
  })
})
