import type { FocusView } from './mindMapLayout'

export type MapViewMode = 'focus' | 'whole'

interface MapToolbarProps {
  focusView: FocusView | null
  viewMode: MapViewMode
  onViewModeChange?: (mode: MapViewMode) => void
  onFocusNode: (nodeId: string) => void
  nodeCount: number
  showViewToggle?: boolean
}

const toggleButtonClass = (active: boolean) =>
  `rounded-md px-2.5 py-1 text-xs font-semibold transition ${
    active
      ? 'bg-white text-moss shadow-sm'
      : 'text-stone-600 hover:text-ink'
  }`

export default function MapToolbar({
  focusView,
  viewMode,
  onViewModeChange,
  onFocusNode,
  nodeCount,
  showViewToggle = true,
}: MapToolbarProps) {
  const parent = focusView?.parent ?? null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-white px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {viewMode === 'whole' && showViewToggle ? (
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">
              Whole map · {nodeCount} {nodeCount === 1 ? 'node' : 'nodes'}
            </p>
            <p className="text-xs text-stone-500">
              Click a node to focus on its branches.
            </p>
          </div>
        ) : focusView ? (
          <>
            {parent && (
              <button
                type="button"
                data-testid="mindmap-parent-button"
                onClick={() => onFocusNode(parent.id)}
                aria-label={`Go to parent: ${parent.title}`}
                title={`Parent: ${parent.title}`}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-xs font-semibold text-stone-700 transition hover:border-moss/40 hover:bg-leaf/40 hover:text-moss focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-moss"
              >
                <span aria-hidden="true">←</span>
                <span className="max-w-[130px] truncate">
                  Parent: {parent.title}
                </span>
              </button>
            )}
            <nav
              aria-label="Map path"
              data-testid="mindmap-breadcrumb"
              className="min-w-0"
            >
              <ol className="flex items-center gap-1 overflow-x-auto text-xs text-stone-500">
                {focusView.breadcrumb.map((node, index) => {
                  const isCurrent = node.id === focusView.focus.id
                  return (
                    <li
                      key={node.id}
                      className="flex shrink-0 items-center gap-1"
                    >
                      {index > 0 && <span aria-hidden="true">›</span>}
                      {isCurrent ? (
                        <span
                          aria-current="page"
                          className="whitespace-nowrap font-semibold text-ink"
                        >
                          {node.title}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onFocusNode(node.id)}
                          title={node.title}
                          className="max-w-[140px] truncate rounded px-1 py-0.5 transition hover:bg-stone-100 hover:text-moss focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-moss"
                        >
                          {node.title}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ol>
            </nav>
          </>
        ) : null}
      </div>

      {showViewToggle && onViewModeChange && (
        <div
          role="group"
          aria-label="Map view"
          data-testid="map-view-toggle"
          className="flex shrink-0 rounded-lg border border-stone-200 bg-stone-100 p-0.5"
        >
          <button
            type="button"
            aria-pressed={viewMode === 'focus'}
            onClick={() => onViewModeChange('focus')}
            className={toggleButtonClass(viewMode === 'focus')}
          >
            Focus
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'whole'}
            onClick={() => onViewModeChange('whole')}
            className={toggleButtonClass(viewMode === 'whole')}
          >
            Whole map
          </button>
        </div>
      )}
    </div>
  )
}
