import type { SourceRecord } from '../types'

interface BranchSourcesProps {
  sources: SourceRecord[]
}

export default function BranchSources({ sources }: BranchSourcesProps) {
  if (sources.length === 0) {
    return (
      <p className="text-sm text-stone-500">
        No sources are attached to this node yet.
      </p>
    )
  }

  return (
    <ul className="space-y-2.5">
      {sources.map((source) => (
        <li
          key={source.id}
          className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {source.kind === 'web' && source.url ? (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="break-words font-medium text-moss hover:underline"
                >
                  {source.title}
                </a>
              ) : (
                <span className="break-words font-medium text-ink">
                  {source.title}
                </span>
              )}
              {source.location && (
                <p className="mt-0.5 text-xs text-stone-500">{source.location}</p>
              )}
            </div>
            <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-500 ring-1 ring-stone-200">
              {source.kind === 'web' ? 'Web' : 'Document'}
            </span>
          </div>
          {source.quote && (
            <p className="mt-1.5 border-l-2 border-stone-300 pl-2 text-xs italic text-stone-600">
              “{source.quote}”
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
