import type { NodeRecord } from '../types'
import { InlineText } from './MarkdownText'

export type NodeCardVariant = 'center' | 'child' | 'overview'

interface NodeCardProps {
  node: NodeRecord
  sourceCount: number
  variant: NodeCardVariant
  selected?: boolean
  expanding?: boolean
  isNew?: boolean
  actionsDisabled?: boolean
  fluid?: boolean
  measurement?: boolean
  onSelect?: (nodeId: string) => void
  onExplore?: (nodeId: string) => void
}

// Keep these numbers in sync with SIZE_CLASSES below (Tailwind needs literal
// class names, so the classes cannot be built from the numbers).
export const NODE_CARD_SIZES = {
  center: { width: 260, minHeight: 152 },
  child: { width: 200, minHeight: 108 },
  overview: { width: 184, minHeight: 72 },
} as const

const SIZE_CLASSES: Record<NodeCardVariant, string> = {
  center: 'min-h-[152px] w-[260px]',
  child: 'min-h-[108px] w-[200px]',
  overview: 'min-h-[72px] w-[184px]',
}

export default function NodeCard({
  node,
  sourceCount,
  variant,
  selected = false,
  expanding = false,
  isNew = false,
  actionsDisabled = false,
  fluid = false,
  measurement = false,
  onSelect,
  onExplore,
}: NodeCardProps) {
  const isRoot = node.depth === 0
  const explored = Boolean(node.explored_at)
  const exploreDisabled = actionsDisabled || expanding
  const isOverview = variant === 'overview'
  const sizeClass = fluid && !isOverview ? 'w-full' : SIZE_CLASSES[variant]
  const paddingClass = isOverview
    ? 'px-2.5 py-1.5'
    : variant === 'center'
      ? 'px-3 py-2.5'
      : 'px-2.5 py-2'

  return (
    <div
      data-testid={measurement ? undefined : `mindmap-node-${node.id}`}
      data-variant={variant}
      role={measurement ? undefined : 'button'}
      tabIndex={measurement ? undefined : 0}
      aria-pressed={measurement ? undefined : selected}
      aria-label={
        measurement
          ? undefined
          : `${isRoot ? 'Root' : 'Branch'}: ${node.title}`
      }
      title={measurement ? undefined : node.title}
      onClick={
        measurement
          ? undefined
          : (event) => {
              event.stopPropagation()
              onSelect?.(node.id)
            }
      }
      onKeyDown={
        measurement
          ? undefined
          : (event) => {
              if (event.target !== event.currentTarget) {
                return
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect?.(node.id)
              }
            }
      }
      className={`${sizeClass} ${paddingClass} flex flex-col overflow-hidden rounded-xl border text-left shadow-sm transition ${
        onSelect ? 'cursor-pointer' : ''
      } ${
        selected
          ? 'border-moss bg-white ring-2 ring-leaf'
          : 'border-stone-200 bg-white hover:border-moss/50 hover:shadow-md'
      } ${isRoot ? 'border-moss/40 bg-leaf/40' : ''} ${
        isNew ? 'new-node-highlight ring-2 ring-amber-300' : ''
      }`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            isRoot ? 'bg-moss text-white' : 'bg-stone-100 text-stone-600'
          }`}
        >
          {isRoot ? 'Root' : 'Branch'}
        </span>
        <div className="flex items-center gap-1.5">
          {expanding && (
            <span
              className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-300 border-t-amber-800"
              role="status"
              aria-label="Researching branch"
            />
          )}
          {explored &&
            (isOverview ? (
              <span
                className="h-2 w-2 rounded-full bg-moss"
                role="img"
                aria-label="Explored"
              />
            ) : (
              <span className="rounded-full bg-leaf px-1.5 py-0.5 text-[10px] font-semibold text-moss">
                Explored
              </span>
            ))}
        </div>
      </div>

      <h3
        className={`mt-1.5 break-words font-semibold leading-snug text-ink [overflow-wrap:anywhere] ${
          isOverview
            ? 'text-xs'
            : variant === 'center'
              ? 'line-clamp-4 text-sm'
              : 'line-clamp-4 text-[13px]'
        }`}
      >
        <InlineText text={node.title} />
      </h3>

      {!isOverview && node.hook && (
        <p
          title={node.hook}
          className={`mt-1 break-words leading-snug text-stone-600 [overflow-wrap:anywhere] ${
            variant === 'center'
              ? 'line-clamp-4 text-xs'
              : 'line-clamp-4 text-[11px]'
          }`}
        >
          <InlineText text={node.hook} />
        </p>
      )}

      <div
        className={`mt-auto flex shrink-0 items-center justify-between gap-2 ${
          isOverview ? 'pt-1' : 'pt-1.5'
        }`}
      >
        <span className="text-[11px] text-stone-500">
          {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}
        </span>
        {!isOverview && !isRoot && !explored && (
          <button
            type="button"
            disabled={exploreDisabled}
            aria-label={`Explore ${node.title}`}
            onClick={(event) => {
              event.stopPropagation()
              onExplore?.(node.id)
            }}
            className="rounded-md border border-moss/40 bg-white px-2 py-0.5 text-[11px] font-medium text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            {expanding ? 'Researching…' : 'Explore'}
          </button>
        )}
      </div>
    </div>
  )
}
