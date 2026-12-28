import { useLayoutEffect, useMemo, useRef } from 'react'
import type { SourceRecord } from '../types'
import NodeCard from './NodeCard'
import { getLeafStatus, type FocusView } from './mindMapLayout'

interface MobileFocusStackProps {
  focusView: FocusView
  selectedNodeId: string | null
  sources: SourceRecord[]
  expandingNodeId: string | null
  newNodeIds: string[]
  actionsDisabled: boolean
  onSelectNode: (nodeId: string) => void
  onExplore: (nodeId: string) => void
}

export default function MobileFocusStack({
  focusView,
  selectedNodeId,
  sources,
  expandingNodeId,
  newNodeIds,
  actionsDisabled,
  onSelectNode,
  onExplore,
}: MobileFocusStackProps) {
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
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const { focus, children } = focusView
  const leafStatus = getLeafStatus(
    focus,
    children,
    focus.id === expandingNodeId,
  )

  useLayoutEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0
    }
  }, [focus.id])

  return (
    <div
      ref={scrollRef}
      className="h-full space-y-3 overflow-y-auto overscroll-contain bg-stone-50 p-3"
      data-testid="mindmap-mobile-stack"
    >
      <div className="flex justify-center">
        <div key={focus.id} className="mindmap-mobile-card w-full max-w-[320px]">
          <NodeCard
            node={focus}
            sourceCount={sourceCounts.get(focus.id) ?? 0}
            variant="center"
            selected={focus.id === selectedNodeId}
            fluid
            expanding={focus.id === expandingNodeId}
            isNew={newNodeSet.has(focus.id)}
            actionsDisabled={actionsDisabled}
            onSelect={onSelectNode}
            onExplore={onExplore}
          />
        </div>
      </div>

      {children.length > 0 && (
        <div className="flex flex-col items-center">
          {children.map((child) => (
            <div
              key={child.id}
              className="mindmap-mobile-card flex w-full max-w-[320px] flex-col items-center"
            >
              <div className="h-4 w-px bg-stone-300" aria-hidden="true" />
              <NodeCard
                node={child}
                sourceCount={sourceCounts.get(child.id) ?? 0}
                variant="child"
                selected={child.id === selectedNodeId}
                fluid
                expanding={child.id === expandingNodeId}
                isNew={newNodeSet.has(child.id)}
                actionsDisabled={actionsDisabled}
                onSelect={onSelectNode}
                onExplore={onExplore}
              />
            </div>
          ))}
        </div>
      )}

      {leafStatus && (
        <p
          data-testid="mindmap-leaf-status"
          className="mx-auto max-w-[280px] rounded-full border border-stone-200 bg-white px-3 py-1.5 text-center text-xs font-medium text-stone-600 shadow-sm"
        >
          {leafStatus}
        </p>
      )}
    </div>
  )
}
