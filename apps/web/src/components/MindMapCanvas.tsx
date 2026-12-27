import { useMemo } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { NodeRecord, SourceRecord } from '../types'
import type { FitPadding } from './FitViewOnChange'
import FocusMapView from './FocusMapView'
import MapToolbar, { type MapViewMode } from './MapToolbar'
import MobileFocusStack from './MobileFocusStack'
import WholeMapView from './WholeMapView'
import { getFocusFitKey, getFocusView } from './mindMapLayout'

export type { MapViewMode }

interface MindMapCanvasProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  focusedNodeId: string | null
  selectedNodeId: string | null
  viewMode: MapViewMode
  onViewModeChange: (mode: MapViewMode) => void
  panelInset: number
  expandingNodeId?: string | null
  newNodeIds?: string[]
  actionsDisabled?: boolean
  onSelectNode: (nodeId: string) => void
  onDrillDown: (nodeId: string) => void
  onPaneClick: () => void
  onExplore?: (nodeId: string) => void
}

export default function MindMapCanvas({
  nodes,
  sources,
  focusedNodeId,
  selectedNodeId,
  viewMode,
  onViewModeChange,
  panelInset,
  expandingNodeId = null,
  newNodeIds = [],
  actionsDisabled = false,
  onSelectNode,
  onDrillDown,
  onPaneClick,
  onExplore = () => {},
}: MindMapCanvasProps) {
  const isWide = useMediaQuery('(min-width: 640px)')
  const focusView = useMemo(
    () => getFocusView(nodes, focusedNodeId),
    [nodes, focusedNodeId],
  )
  const effectiveViewMode: MapViewMode = isWide ? viewMode : 'focus'
  const baseFitKey =
    effectiveViewMode === 'whole'
      ? nodes.map((node) => node.id).join(',')
      : focusView
        ? getFocusFitKey(focusView)
        : ''
  const fitKey = `${baseFitKey}:${panelInset}`
  const fitPadding = useMemo<FitPadding>(
    () => ({ top: 64, left: 64, right: panelInset + 24, bottom: 64 }),
    [panelInset],
  )

  return (
    <div
      className="absolute inset-0 overflow-hidden bg-stone-50"
      data-testid="mind-map-canvas"
      aria-label="Mind map"
    >
      <MapToolbar
        focusView={focusView}
        viewMode={effectiveViewMode}
        onViewModeChange={isWide ? onViewModeChange : undefined}
        onDrillDown={onDrillDown}
        nodeCount={nodes.length}
        showViewToggle={isWide}
        panelInset={panelInset}
      />

      {!isWide ? (
        focusView && (
          <MobileFocusStack
            focusView={focusView}
            selectedNodeId={selectedNodeId}
            sources={sources}
            expandingNodeId={expandingNodeId}
            newNodeIds={newNodeIds}
            actionsDisabled={actionsDisabled}
            onSelectNode={onSelectNode}
            onExplore={onExplore}
          />
        )
      ) : effectiveViewMode === 'whole' ? (
        <WholeMapView
          nodes={nodes}
          sources={sources}
          selectedNodeId={selectedNodeId}
          expandingNodeId={expandingNodeId}
          newNodeIds={newNodeIds}
          actionsDisabled={actionsDisabled}
          onSelectNode={onSelectNode}
          onPaneClick={onPaneClick}
          fitKey={fitKey}
          fitPadding={fitPadding}
        />
      ) : (
        focusView && (
          <FocusMapView
            focusView={focusView}
            selectedNodeId={selectedNodeId}
            sources={sources}
            expandingNodeId={expandingNodeId}
            newNodeIds={newNodeIds}
            actionsDisabled={actionsDisabled}
            onSelectNode={onSelectNode}
            onPaneClick={onPaneClick}
            onExplore={onExplore}
            fitKey={fitKey}
            fitPadding={fitPadding}
            panelInset={panelInset}
          />
        )
      )}
    </div>
  )
}
