import type { NodeRecord, SourceRecord } from '../types'
import BranchSources from './BranchSources'
import MarkdownText, { InlineText } from './MarkdownText'
import { getDigestSummary } from './branchDigestHelpers'

interface BranchDigestProps {
  node: NodeRecord
  sources: SourceRecord[]
  expanding?: boolean
  controlsDisabled?: boolean
  onExplore?: (nodeId: string) => void
}

export default function BranchDigest({
  node,
  sources,
  expanding = false,
  controlsDisabled = false,
  onExplore,
}: BranchDigestProps) {
  const summary = getDigestSummary(node)
  const explored = Boolean(node.explored_at)

  return (
    <div className="space-y-4">
      {summary && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            In short
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-stone-700">
            <InlineText text={summary} />
          </p>
        </section>
      )}

      {node.key_points.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
          {node.key_points.map((point) => (
            <li key={point}>
              <InlineText text={point} />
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
            <MarkdownText text={node.explanation} />
          </div>
        </details>
      ) : (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3 py-3 text-sm text-stone-500">
          Explanation and key points will appear here after you explore this branch.
        </div>
      )}

      {!explored && onExplore && (
        <button
          type="button"
          onClick={() => onExplore(node.id)}
          disabled={controlsDisabled}
          className="w-full rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {expanding ? 'Researching…' : 'Explore this branch'}
        </button>
      )}

      {sources.length > 0 ? (
        <details
          data-testid="branch-sources"
          className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2"
        >
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-stone-600">
            Sources · {sources.length}
          </summary>
          <div className="mt-2">
            <BranchSources sources={sources} />
          </div>
        </details>
      ) : (
        <BranchSources sources={sources} />
      )}
    </div>
  )
}
