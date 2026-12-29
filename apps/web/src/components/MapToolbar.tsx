import { InlineText } from './MarkdownText'
import { FocusIcon, MapIcon } from './icons'
import type { FocusView } from './mindMapLayout'

export type MapViewMode = 'focus' | 'whole'

interface MapToolbarProps {
  focusView: FocusView | null
  viewMode: MapViewMode
  onViewModeChange?: (mode: MapViewMode) => void
  onDrillDown: (nodeId: string) => void
  nodeCount: number
  showViewToggle?: boolean
  panelInset?: number
}

const toggleButtonClass = (active: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
    active
      ? 'bg-white text-moss shadow-sm'
      : 'text-stone-600 hover:text-ink'
  }`

export default function MapToolbar({
  focusView,
  viewMode,
  onViewModeChange,
  onDrillDown,
  nodeCount,
  showViewToggle = true,
  panelInset = 0,
}: MapToolbarProps) {
  const parent = focusView?.parent ?? null

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2">
        {viewMode === 'whole' && showViewToggle ? (
          <div className="pointer-events-auto rounded-full border border-stone-200 bg-white/90 px-3 py-1.5 text-xs font-semibold text-ink shadow-sm backdrop-blur">
            Whole map · {nodeCount} {nodeCount === 1 ? 'node' : 'nodes'}
          </div>
        ) : focusView && parent ? (
          <button
            type="button"
            data-testid="mindmap-parent-button"
            onClick={() => onDrillDown(parent.id)}
            aria-label={`Go to parent: ${parent.title}`}
            title={`Parent: ${parent.title}`}
            className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-full border border-stone-200 bg-white/90 px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-sm backdrop-blur transition hover:border-moss/40 hover:bg-leaf/40 hover:text-moss focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-moss"
          >
            <span aria-hidden="true">←</span>
            <span className="max-w-[160px] truncate">
              Parent: <InlineText text={parent.title} />
            </span>
          </button>
        ) : null}
      </div>

      {showViewToggle && onViewModeChange && (
        <div
          role="group"
          aria-label="Map view"
          data-testid="map-view-toggle"
          style={{ right: panelInset + 12, bottom: 12 }}
          className="pointer-events-auto absolute flex shrink-0 rounded-full border border-stone-200 bg-white/90 p-0.5 shadow-sm backdrop-blur"
        >
          <button
            type="button"
            aria-pressed={viewMode === 'focus'}
            onClick={() => onViewModeChange('focus')}
            className={toggleButtonClass(viewMode === 'focus')}
          >
            <FocusIcon />
            Focus
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'whole'}
            onClick={() => onViewModeChange('whole')}
            className={toggleButtonClass(viewMode === 'whole')}
          >
            <MapIcon />
            Whole map
          </button>
        </div>
      )}
    </div>
  )
}
