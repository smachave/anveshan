import { useCallback, useLayoutEffect, useRef } from 'react'
import type { NodeRecord } from '../types'
import NodeCard from './NodeCard'
import {
  WHOLE_NODE_MIN_HEIGHT,
  WHOLE_NODE_WIDTH,
} from './wholeMapLayout'

interface OverviewNodeMeasurerProps {
  nodes: NodeRecord[]
  sourceCounts: ReadonlyMap<string, number>
  onMeasure: (heights: ReadonlyMap<string, number>) => void
}

/**
 * Renders off-screen overview cards at the same width as the whole-map cards
 * and reports their real rendered heights. Dagre needs those heights before it
 * can position nodes without overlap or clipped titles.
 */
export default function OverviewNodeMeasurer({
  nodes,
  sourceCounts,
  onMeasure,
}: OverviewNodeMeasurerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const nodeKey = nodes.map((node) => node.id).join('\u0000')

  const measure = useCallback(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const heights = new Map<string, number>()
    container
      .querySelectorAll<HTMLElement>('[data-measure-node-id]')
      .forEach((element) => {
        const nodeId = element.dataset.measureNodeId
        if (!nodeId) {
          return
        }
        const measured = element.getBoundingClientRect().height
        heights.set(
          nodeId,
          Math.max(WHOLE_NODE_MIN_HEIGHT, Math.ceil(measured)),
        )
      })
    onMeasure(heights)
  }, [onMeasure])

  // Measure before paint after every render so title or source-count updates
  // never flash a stale layout.
  useLayoutEffect(() => {
    measure()
  })

  // Re-measure when web fonts or KaTeX fonts settle and change card heights.
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => measure())
    container
      .querySelectorAll<HTMLElement>('[data-measure-node-id]')
      .forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [measure, nodeKey])

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="whole-map-measure-layer"
      className="pointer-events-none absolute left-[-10000px] top-0"
      style={{ width: WHOLE_NODE_WIDTH, visibility: 'hidden' }}
    >
      {nodes.map((node) => (
        <div key={node.id} data-measure-node-id={node.id}>
          <NodeCard
            node={node}
            sourceCount={sourceCounts.get(node.id) ?? 0}
            variant="overview"
            measurement
          />
        </div>
      ))}
    </div>
  )
}
