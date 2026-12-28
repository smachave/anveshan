import { useCallback, useEffect, useRef, useState } from 'react'
import { resolveCitation } from '../api/client'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { CitationRecord, CitationResolution } from '../types'

export interface CitationDetailsProps {
  workspaceId: string
  messageId: string | null
  citations: CitationRecord[]
  anchor: HTMLElement | null
  excerptCache: Record<string, CitationResolution>
  onExcerptResolved: (key: string, resolution: CitationResolution) => void
  onClose: () => void
}

export function citationCacheKey(
  messageId: string | null,
  citeId: string | null | undefined,
): string {
  return `${messageId ?? 'streaming'}:${citeId ?? ''}`
}

function CitationItem({
  workspaceId,
  messageId,
  citation,
  cacheKey,
  cached,
  onResolved,
}: {
  workspaceId: string
  messageId: string | null
  citation: CitationRecord
  cacheKey: string
  cached: CitationResolution | undefined
  onResolved: (key: string, resolution: CitationResolution) => void
}) {
  const citeId = citation.cite_id ?? ''
  const isWeb = citation.kind === 'web'
  const directExcerpt = citation.quote ?? citation.snippet ?? null
  const needsResolve =
    !isWeb && !directExcerpt && Boolean(messageId) && Boolean(citeId)
  const [loading, setLoading] = useState(needsResolve && !cached)
  const [error, setError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    if (!needsResolve || cached) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    resolveCitation(workspaceId, messageId as string, citeId)
      .then((resolution) => {
        if (cancelled) {
          return
        }
        onResolved(cacheKey, resolution)
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) {
          return
        }
        setLoading(false)
        setError(
          err instanceof Error ? err.message : 'Could not load excerpt',
        )
      })
    return () => {
      cancelled = true
    }
  }, [
    needsResolve,
    cached,
    workspaceId,
    messageId,
    citeId,
    cacheKey,
    retryKey,
    onResolved,
  ])

  const title =
    cached?.title || citation.title || citation.url || 'Source'
  const location = cached?.location ?? citation.location ?? null
  const sourceUrl = citation.url ?? cached?.source_url ?? null
  const excerpt = cached ? cached.excerpt : directExcerpt
  const excerptFormat = cached ? cached.excerpt_format : directExcerpt ? 'text' : null
  const available = cached ? cached.available : Boolean(directExcerpt)

  return (
    <div
      data-testid={`citation-item-${citeId || 'source'}`}
      className="text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words font-semibold text-ink">{title}</p>
        <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-500">
          {isWeb ? 'Web' : 'Document'}
        </span>
      </div>
      {location && <p className="mt-0.5 text-xs text-stone-500">{location}</p>}

      {loading ? (
        <p className="mt-2 text-xs text-stone-500" role="status">
          Loading excerpt…
        </p>
      ) : error ? (
        <div
          className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700"
          role="alert"
        >
          <p>Could not load excerpt</p>
          <button
            type="button"
            onClick={() => setRetryKey((key) => key + 1)}
            className="mt-1 font-semibold underline"
          >
            Retry
          </button>
        </div>
      ) : excerpt ? (
        excerptFormat === 'csv' ? (
          <pre
            data-testid="citation-excerpt"
            className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-stone-100 p-2 font-mono text-xs text-stone-700"
          >
            {excerpt}
          </pre>
        ) : (
          <blockquote
            data-testid="citation-excerpt"
            className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-stone-300 pl-3 text-sm italic text-stone-600"
          >
            {excerpt}
          </blockquote>
        )
      ) : (
        <p
          data-testid="citation-unavailable"
          className="mt-2 text-xs text-stone-500"
        >
          {available
            ? 'Excerpt unavailable for this source.'
            : 'Excerpt unavailable for this source.'}
        </p>
      )}

      {isWeb && sourceUrl && (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-xs font-semibold text-moss hover:underline"
        >
          Open source
        </a>
      )}
    </div>
  )
}

function CitationList({
  workspaceId,
  messageId,
  citations,
  excerptCache,
  onExcerptResolved,
}: Omit<CitationDetailsProps, 'anchor' | 'onClose'>) {
  return (
    <div className="space-y-3">
      {citations.map((citation, index) => {
        const key = citationCacheKey(messageId, citation.cite_id)
        return (
          <div
            key={`${citation.cite_id ?? 'source'}-${index}`}
            className={index > 0 ? 'border-t border-stone-100 pt-3' : undefined}
          >
            <CitationItem
              workspaceId={workspaceId}
              messageId={messageId}
              citation={citation}
              cacheKey={key}
              cached={excerptCache[key]}
              onResolved={onExcerptResolved}
            />
          </div>
        )
      })}
    </div>
  )
}

function useCloseOnOutside(
  anchor: HTMLElement | null,
  popoverRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  const close = useCallback(() => {
    anchor?.focus()
    onClose()
  }, [anchor, onClose])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node | null
      if (!target) {
        return
      }
      if (popoverRef.current?.contains(target)) {
        return
      }
      if (anchor && (anchor === target || anchor.contains(target))) {
        return
      }
      close()
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousedown', handleMouseDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousedown', handleMouseDown)
    }
  }, [anchor, close, popoverRef])

  return close
}

function usePopoverPosition(
  anchor: HTMLElement | null,
  enabled: boolean,
): { top: number; left: number } {
  const [position, setPosition] = useState({ top: 0, left: 0 })

  useEffect(() => {
    if (!enabled || !anchor) {
      return
    }
    const update = () => {
      const rect = anchor.getBoundingClientRect()
      const width = 320
      const margin = 12
      const viewportWidth = window.innerWidth || 1024
      const viewportHeight = window.innerHeight || 768
      let left = rect.left
      if (left + width + margin > viewportWidth) {
        left = viewportWidth - width - margin
      }
      left = Math.max(margin, left)
      let top = rect.bottom + 8
      if (top + 240 > viewportHeight) {
        top = Math.max(margin, rect.top - 248)
      }
      setPosition({ top, left })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, enabled])

  return position
}

export function CitationPopover(props: CitationDetailsProps) {
  const { anchor, onClose } = props
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const close = useCloseOnOutside(anchor, popoverRef, onClose)
  const position = usePopoverPosition(anchor, true)

  useEffect(() => {
    popoverRef.current?.focus()
  }, [])

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Citation details"
      tabIndex={-1}
      data-testid="citation-popover"
      style={{
        position: 'fixed',
        top: position.top,
        left: position.left,
        width: 320,
      }}
      className="z-50 max-h-[60vh] overflow-y-auto rounded-xl border border-stone-200 bg-white p-3 shadow-2xl focus:outline-none"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
          Sources
        </h3>
        <button
          type="button"
          onClick={close}
          aria-label="Close citation details"
          className="rounded-lg px-2 py-0.5 text-sm text-stone-500 hover:bg-stone-100"
        >
          ×
        </button>
      </div>
      <div className="mt-2">
        <CitationList {...props} />
      </div>
    </div>
  )
}

export function CitationSheet(props: CitationDetailsProps) {
  const { anchor, onClose } = props
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const close = useCloseOnOutside(anchor, popoverRef, onClose)

  useEffect(() => {
    popoverRef.current?.focus()
  }, [])

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-stone-900/20"
        aria-hidden="true"
      />
      <div
        ref={popoverRef}
        role="dialog"
        aria-modal="true"
        aria-label="Citation details"
        tabIndex={-1}
        data-testid="citation-sheet"
        className="fixed inset-x-0 bottom-0 z-50 max-h-[70dvh] overflow-y-auto rounded-t-2xl border-t border-stone-200 bg-white p-4 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Sources
          </h3>
          <button
            type="button"
            onClick={close}
            aria-label="Close citation details"
            className="rounded-lg px-2 py-0.5 text-sm text-stone-500 hover:bg-stone-100"
          >
            ×
          </button>
        </div>
        <div className="mt-2">
          <CitationList {...props} />
        </div>
      </div>
    </>
  )
}

export default function CitationDetails(props: CitationDetailsProps) {
  const isDesktop = useMediaQuery('(min-width: 640px)')
  if (props.citations.length === 0) {
    return null
  }
  return isDesktop ? (
    <CitationPopover {...props} />
  ) : (
    <CitationSheet {...props} />
  )
}
