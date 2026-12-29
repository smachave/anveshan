import { useEffect, useMemo, useState } from 'react'
import type {
  CitationRecord,
  CitationResolution,
  NodeRecord,
  SourceRecord,
} from '../types'
import CitationDetails from './CitationPopover'
import MarkdownText, { InlineText } from './MarkdownText'
import { getDigestSummary } from './branchDigestHelpers'

interface BranchDigestProps {
  node: NodeRecord
  sources: SourceRecord[]
  workspaceId: string
}

const EMPTY_EXCERPT_CACHE: Record<string, CitationResolution> = {}
const noopExcerptResolved = () => {}

export default function BranchDigest({
  node,
  sources,
  workspaceId,
}: BranchDigestProps) {
  const summary = getDigestSummary(node)
  const [citationPopover, setCitationPopover] = useState<{
    citeIds: string[]
    anchor: HTMLElement
  } | null>(null)

  useEffect(() => {
    setCitationPopover(null)
  }, [node.id])

  const citations = useMemo<CitationRecord[]>(
    () =>
      sources.map((source) => ({
        cite_id: source.id,
        kind: source.kind,
        title: source.title,
        url: source.url,
        location: source.location,
        quote: source.quote,
      })),
    [sources],
  )

  const popoverCitations = useMemo(() => {
    if (!citationPopover) {
      return []
    }
    const byId = new Map(
      citations
        .filter((citation) => citation.cite_id)
        .map((citation) => [citation.cite_id as string, citation]),
    )
    return citationPopover.citeIds
      .map((id) => byId.get(id))
      .filter((citation): citation is CitationRecord => Boolean(citation))
  }, [citationPopover, citations])

  const handleCitationClick = (
    citeIds: string[],
    anchor: HTMLElement,
  ) => {
    setCitationPopover({ citeIds, anchor })
  }

  return (
    <div className="space-y-4">
      {summary && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            In short
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-stone-700">
            <InlineText
              text={summary}
              citations={citations}
              onCitationClick={handleCitationClick}
            />
          </p>
        </section>
      )}

      {node.key_points.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
          {node.key_points.map((point) => (
            <li key={point}>
              <InlineText
                text={point}
                citations={citations}
                onCitationClick={handleCitationClick}
              />
            </li>
          ))}
        </ul>
      )}

      {node.explanation ? (
        <details
          data-testid="branch-explanation"
          className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2"
        >
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-stone-600">
            Read full explanation
          </summary>
          <div className="mt-2">
            <MarkdownText
              text={node.explanation}
              citations={citations}
              onCitationClick={handleCitationClick}
            />
          </div>
        </details>
      ) : (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3 py-3 text-sm text-stone-500">
          Explanation and key points will appear here after you explore this branch.
        </div>
      )}

      {citationPopover && (
        <CitationDetails
          workspaceId={workspaceId}
          messageId={null}
          citations={popoverCitations}
          anchor={citationPopover.anchor}
          excerptCache={EMPTY_EXCERPT_CACHE}
          onExcerptResolved={noopExcerptResolved}
          onClose={() => setCitationPopover(null)}
        />
      )}
    </div>
  )
}
