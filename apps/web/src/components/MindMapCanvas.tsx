import { useMemo } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { NodeRecord, SourceRecord } from '../types'
import FocusMapView from './FocusMapView'
import MapToolbar, { type MapViewMode } from './MapToolbar'
import MobileFocusStack from './MobileFocusStack'
import WholeMapView from './WholeMapView'
import { getFocusView } from './mindMapLayout'

export type { MapViewMode }

interface MindMapCanvasProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  focusedNodeId: string | null
  viewMode: MapViewMode
  onViewModeChange: (mode: MapViewMode) => void
  expandingNodeId?: string | null
  newNodeIds?: string[]
  actionsDisabled?: boolean
  onFocusNode: (nodeId: string) => void
  onOverview: () => void
  onExplore?: (nodeId: string) => void
}

export default function MindMapCanvas({
  nodes,
  sources,
  focusedNodeId,
  viewMode,
  onViewModeChange,
  expandingNodeId = null,
  newNodeIds = [],
  actionsDisabled = false,
  onFocusNode,
  onOverview,
  onExplore = () => {},
}: MindMapCanvasProps) {
  const isWide = useMediaQuery('(min-width: 640px)')
  const focusView = useMemo(
    () => getFocusView(nodes, focusedNodeId),
    [nodes, focusedNodeId],
  )
  const effectiveViewMode: MapViewMode = isWide ? viewMode : 'focus'

  return (
    <div
      className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-50 shadow-sm"
      data-testid="mind-map-canvas"
      aria-label="Mind map"
    >
      <MapToolbar
        focusView={focusView}
        viewMode={effectiveViewMode}
        onViewModeChange={isWide ? onViewModeChange : undefined}
        onFocusNode={onFocusNode}
        nodeCount={nodes.length}
        showViewToggle={isWide}
      />

      {!isWide ? (
        focusView && (
          <MobileFocusStack
            focusView={focusView}
            sources={sources}
            expandingNodeId={expandingNodeId}
            newNodeIds={newNodeIds}
            actionsDisabled={actionsDisabled}
            onFocusNode={onFocusNode}
            onExplore={onExplore}
          />
        )
      ) : effectiveViewMode === 'whole' ? (
        <WholeMapView
          nodes={nodes}
          sources={sources}
          focusView={focusView}
          expandingNodeId={expandingNodeId}
          newNodeIds={newNodeIds}
          actionsDisabled={actionsDisabled}
          onFocusNode={onFocusNode}
          onOverview={onOverview}
        />
      ) : (
        focusView && (
          <FocusMapView
            focusView={focusView}
            sources={sources}
            expandingNodeId={expandingNodeId}
            newNodeIds={newNodeIds}
            actionsDisabled={actionsDisabled}
            onFocusNode={onFocusNode}
            onOverview={onOverview}
            onExplore={onExplore}
          />
        )
      )}
    </div>
  )
}
