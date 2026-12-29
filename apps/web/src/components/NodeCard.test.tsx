import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { NodeRecord } from '../types'
import NodeCard from './NodeCard'

const node: NodeRecord = {
  id: 'node-1',
  workspace_id: 'ws-1',
  parent_id: 'root',
  title: 'A deliberately long branch title that wraps across several lines',
  title_normalized: 'a deliberately long branch title',
  hook: 'A long hook that needs more than one line to be read in full on a card.',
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
}

describe('NodeCard', () => {
  it('lets focus cards grow to show long titles and hooks', () => {
    render(<NodeCard node={node} sourceCount={1} variant="child" />)

    const card = screen.getByTestId('mindmap-node-node-1')
    expect(card).toHaveClass('min-h-[108px]')
    expect(card).not.toHaveClass('h-[108px]')

    const title = screen.getByRole('heading', { name: node.title })
    expect(title).toHaveClass('line-clamp-4')
    expect(title).not.toHaveClass('line-clamp-2')

    const hook = screen.getByText(node.hook)
    expect(hook).toHaveClass('line-clamp-4')
    expect(hook).not.toHaveClass('line-clamp-1')
  })

  it('grows overview cards to show the full title', () => {
    render(<NodeCard node={node} sourceCount={1} variant="overview" />)

    const card = screen.getByTestId('mindmap-node-node-1')
    expect(card).toHaveClass('min-h-[72px]')
    expect(card).not.toHaveClass('h-[72px]')

    const title = screen.getByRole('heading', { name: node.title })
    expect(title).not.toHaveClass('line-clamp-2')
    expect(title).not.toHaveClass('line-clamp-4')
  })

  it('omits interactive semantics from measurement cards', () => {
    render(
      <NodeCard node={node} sourceCount={1} variant="overview" measurement />,
    )

    expect(
      screen.queryByTestId('mindmap-node-node-1'),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders LaTeX in titles and hooks', () => {
    const mathNode = {
      ...node,
      title: 'Energy $E=mc^2$',
      hook: 'Uses \\(c\\) for the speed of light.',
    }
    const { container } = render(
      <NodeCard node={mathNode} sourceCount={1} variant="child" />,
    )

    expect(container.querySelectorAll('.katex')).toHaveLength(2)
  })
})
