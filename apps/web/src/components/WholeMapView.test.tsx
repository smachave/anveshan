import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NodeRecord } from '../types'
import WholeMapView from './WholeMapView'

function makeNode(
  id: string,
  title: string,
  depth: number,
  parentId: string | null,
): NodeRecord {
  return {
    id,
    workspace_id: 'ws-1',
    parent_id: parentId,
    title,
    title_normalized: title.toLowerCase(),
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
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
  }
}

function renderWholeMap(nodes: NodeRecord[]) {
  return render(
    <WholeMapView
      nodes={nodes}
      sources={[]}
      selectedNodeId={null}
      expandingNodeId={null}
      newNodeIds={[]}
      actionsDisabled={false}
      onSelectNode={() => {}}
      onPaneClick={() => {}}
      fitKey="test"
      fitPadding={24}
    />,
  )
}

describe('WholeMapView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sizes flow nodes from the measured card heights', async () => {
    vi.spyOn(
      HTMLElement.prototype,
      'getBoundingClientRect',
    ).mockImplementation(function (this: HTMLElement) {
      const measuredId = this.dataset.measureNodeId
      const height = measuredId === 'long' ? 148 : 72
      const width = measuredId ? 184 : 0
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height: measuredId ? height : 0,
        toJSON: () => ({}),
      } as DOMRect
    })

    renderWholeMap([
      makeNode('root', 'Root', 0, null),
      makeNode('long', 'A long branch title that needs several lines', 1, 'root'),
      makeNode('short', 'Short', 1, 'root'),
    ])

    const longCard = await screen.findByTestId('mindmap-node-long')
    const shortCard = screen.getByTestId('mindmap-node-short')
    const longFlowNode = longCard.closest('.react-flow__node') as HTMLElement
    const shortFlowNode = shortCard.closest('.react-flow__node') as HTMLElement

    await waitFor(() => {
      expect(longFlowNode).toHaveStyle({ width: '184px', height: '148px' })
      expect(shortFlowNode).toHaveStyle({ width: '184px', height: '72px' })
    })

    const measureLayer = screen.getByTestId('whole-map-measure-layer')
    expect(measureLayer).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getAllByTestId('mindmap-node-long')).toHaveLength(1)
  })
})
