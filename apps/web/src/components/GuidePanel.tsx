import { LANGUAGE_BY_CODE, MODE_LABELS } from '../constants/languages'
import type { NodeRecord, SourceRecord, Workspace } from '../types'

interface GuidePanelProps {
  workspace: Workspace
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNode: NodeRecord | null
  onClearSelection: () => void
}

function SourceList({ sources }: { sources: SourceRecord[] }) {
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

function SuggestedQuestions({ questions }: { questions: string[] }) {
  if (questions.length === 0) {
    return null
  }
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        Suggested questions
      </h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {questions.map((question) => (
          <li
            key={question}
            className="rounded-full border border-stone-200 bg-white px-3 py-1 text-xs text-stone-700"
          >
            {question}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function GuidePanel({
  workspace,
  nodes,
  sources,
  selectedNode,
  onClearSelection,
}: GuidePanelProps) {
  const rootNode = nodes.find((node) => node.depth === 0) ?? null

  if (!selectedNode) {
    const language = LANGUAGE_BY_CODE[workspace.language_code]
    return (
      <aside
        className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm"
        data-testid="guide-panel"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
          Workspace overview
        </h2>
        <h3 className="mt-3 text-lg font-semibold text-ink">{workspace.title}</h3>
        {workspace.description && (
          <p className="mt-1 text-sm text-stone-600">{workspace.description}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-stone-600">
          <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
            {MODE_LABELS[workspace.mode] ?? workspace.mode}
          </span>
          <span className="rounded-full bg-stone-100 px-2.5 py-1">
            {language ? `${language.name} (${language.code})` : workspace.language_code}
          </span>
          <span className="rounded-full bg-stone-100 px-2.5 py-1">
            {nodes.length} {nodes.length === 1 ? 'node' : 'nodes'}
          </span>
          <span className="rounded-full bg-stone-100 px-2.5 py-1">
            {sources.length} {sources.length === 1 ? 'source' : 'sources'}
          </span>
        </div>

        {rootNode && (
          <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
              Root overview
            </p>
            <p className="mt-1 text-sm leading-relaxed text-stone-700">
              {rootNode.hook}
            </p>
          </div>
        )}

        {rootNode && rootNode.suggested_questions.length > 0 && (
          <div className="mt-4">
            <SuggestedQuestions questions={rootNode.suggested_questions} />
          </div>
        )}

        <p className="mt-4 text-sm text-stone-500">
          Select a branch on the map to see its hook, suggested questions, and
          sources. Click the background to return to this overview.
        </p>
      </aside>
    )
  }

  const nodeSources = sources.filter((source) => source.node_id === selectedNode.id)
  const explored = Boolean(selectedNode.explored_at)

  return (
    <aside
      className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm"
      data-testid="guide-panel"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            {selectedNode.depth === 0 ? 'Root' : 'Selected branch'}
          </p>
          <h2 className="mt-1 text-lg font-semibold text-ink">
            {selectedNode.title}
          </h2>
        </div>
        {explored && (
          <span className="shrink-0 rounded-full bg-leaf px-2 py-0.5 text-xs font-semibold text-moss">
            Explored
          </span>
        )}
      </div>

      {selectedNode.hook && (
        <p className="mt-2 text-sm leading-relaxed text-stone-700">
          {selectedNode.hook}
        </p>
      )}

      <div className="mt-4">
        <SuggestedQuestions questions={selectedNode.suggested_questions} />
      </div>

      <div className="mt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
          Explanation and key points
        </h3>
        {selectedNode.explanation ? (
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-stone-700">
            {selectedNode.explanation}
          </p>
        ) : (
          <div className="mt-2 rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3 py-3 text-sm text-stone-500">
            {selectedNode.depth === 0
              ? 'This is the root of your map. Select a branch to explore it.'
              : 'Explanation and key points will appear here after you explore this branch.'}
          </div>
        )}
        {selectedNode.key_points.length > 0 && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-700">
            {selectedNode.key_points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
          Sources
        </h3>
        <div className="mt-2">
          <SourceList sources={nodeSources} />
        </div>
      </div>

      <button
        type="button"
        onClick={onClearSelection}
        className="mt-4 text-xs font-medium text-moss hover:underline"
      >
        ← Back to workspace overview
      </button>
    </aside>
  )
}
