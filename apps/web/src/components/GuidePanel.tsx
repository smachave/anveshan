import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LANGUAGE_BY_CODE, MODE_LABELS } from '../constants/languages'
import type {
  MessageRecord,
  NodeRecord,
  RecapRecord,
  SourceRecord,
  Workspace,
} from '../types'
import ChatPanel from './ChatPanel'
import MarkdownText from './MarkdownText'
import SpeakerButton from './SpeakerButton'

export interface QuestionPrefill {
  nodeId: string
  question: string
  key: number
}

interface GuidePanelProps {
  workspace: Workspace
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNode: NodeRecord | null
  onClearSelection: () => void
  onClearNodeContext?: () => void
  onSelectNode?: (nodeId: string) => void
  onExpand: (nodeId: string, question?: string) => void
  expandingNodeId?: string | null
  actionsDisabled?: boolean
  expansionError?: string | null
  onRetryExpansion?: () => void
  prefillQuestion?: QuestionPrefill | null
  onPrefillQuestion?: (nodeId: string, question: string) => void
  messages: MessageRecord[]
  onRefreshChat?: () => void
  chatDisabled?: boolean
  recap?: RecapRecord | null
  showChat?: boolean
}

const MAX_DEPTH = 5

function RecapCard({
  recap,
  workspace,
}: {
  recap: RecapRecord
  workspace: Workspace
}) {
  return (
    <section
      className="mt-4 rounded-xl border border-leaf bg-leaf/30 p-3"
      data-testid="recap-card"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-moss">
          Recap
        </h3>
        <SpeakerButton
          text={recap.content}
          languageCode={workspace.language_code}
          speaker={workspace.tts_speaker}
          workspaceId={workspace.id}
        />
      </div>
      <div className="mt-2 text-sm leading-relaxed text-stone-700">
        <MarkdownText text={recap.summary} />
      </div>
      {recap.recall_questions.length > 0 && (
        <details
          className="mt-3 rounded-lg border border-stone-200 bg-white/70 px-3 py-2"
          data-testid="recap-questions"
        >
          <summary className="cursor-pointer text-xs font-semibold text-stone-700">
            Recall questions ({recap.recall_questions.length})
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-stone-700">
            {recap.recall_questions.map((question, index) => (
              <li key={`${index}-${question}`}>{question}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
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

function SuggestedQuestions({
  questions,
  onPick,
  disabled = false,
}: {
  questions: string[]
  onPick?: (question: string) => void
  disabled?: boolean
}) {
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
          <li key={question}>
            <button
              type="button"
              disabled={disabled || !onPick}
              onClick={() => onPick?.(question)}
              className="rounded-full border border-stone-200 bg-white px-3 py-1 text-left text-xs text-stone-700 transition hover:border-moss/50 hover:bg-leaf/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {question}
            </button>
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
  onClearNodeContext = onClearSelection,
  onSelectNode,
  onExpand,
  expandingNodeId = null,
  actionsDisabled = false,
  expansionError = null,
  onRetryExpansion,
  prefillQuestion = null,
  onPrefillQuestion,
  messages,
  onRefreshChat,
  chatDisabled = false,
  recap = null,
  showChat = true,
}: GuidePanelProps) {
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const rootNode = nodes.find((node) => node.depth === 0) ?? null

  useEffect(() => {
    setQuestion('')
  }, [selectedNode?.id])

  useEffect(() => {
    if (
      prefillQuestion &&
      selectedNode &&
      prefillQuestion.nodeId === selectedNode.id
    ) {
      setQuestion(prefillQuestion.question)
      inputRef.current?.focus()
    }
  }, [prefillQuestion?.key, prefillQuestion?.nodeId, selectedNode?.id])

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
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                Root overview
              </p>
              {rootNode.hook && (
                <SpeakerButton
                  text={rootNode.hook}
                  languageCode={workspace.language_code}
                  speaker={workspace.tts_speaker}
                  workspaceId={workspace.id}
                />
              )}
            </div>
            <p className="mt-1 text-sm leading-relaxed text-stone-700">
              {rootNode.hook}
            </p>
          </div>
        )}

        {rootNode && rootNode.suggested_questions.length > 0 && (
          <div className="mt-4">
            <SuggestedQuestions
              questions={rootNode.suggested_questions}
              disabled={actionsDisabled}
              onPick={(picked) => {
                if (onPrefillQuestion) {
                  onPrefillQuestion(rootNode.id, picked)
                } else {
                  onSelectNode?.(rootNode.id)
                }
              }}
            />
          </div>
        )}

        <p className="mt-4 text-sm text-stone-500">
          Select a branch on the map to see its hook, suggested questions, and
          sources. Click the background to return to this overview.
        </p>

        {recap && <RecapCard recap={recap} workspace={workspace} />}

        {showChat && (
          <ChatPanel
            workspace={workspace}
            messages={messages}
            selectedNode={null}
            onClearNodeContext={onClearNodeContext}
            disabled={chatDisabled}
            onRefresh={onRefreshChat}
          />
        )}
      </aside>
    )
  }

  const nodeSources = sources.filter((source) => source.node_id === selectedNode.id)
  const explored = Boolean(selectedNode.explored_at)
  const hasChildren = nodes.some((node) => node.parent_id === selectedNode.id)
  const isMaxDepth = selectedNode.depth >= MAX_DEPTH
  const isExpandingThis = expandingNodeId === selectedNode.id
  const isExpandingOther =
    Boolean(expandingNodeId) && expandingNodeId !== selectedNode.id
  const controlsDisabled = actionsDisabled || Boolean(expandingNodeId)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedNode || controlsDisabled) {
      return
    }
    const trimmed = question.trim()
    onExpand(selectedNode.id, trimmed || undefined)
    setQuestion('')
  }

  function handlePickSuggested(picked: string) {
    setQuestion(picked)
    inputRef.current?.focus()
  }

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
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {explored && (
            <span className="rounded-full bg-leaf px-2 py-0.5 text-xs font-semibold text-moss">
              Explored
            </span>
          )}
          {explored && hasChildren && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
              Go deeper
            </span>
          )}
        </div>
      </div>

      {selectedNode.hook && (
        <p className="mt-2 text-sm leading-relaxed text-stone-700">
          {selectedNode.hook}
        </p>
      )}

      {isMaxDepth && (
        <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600">
          <span className="font-semibold text-stone-700">Deepest level reached.</span>{' '}
          You can still ask follow-up questions for an explanation-only update.
        </div>
      )}

      {isExpandingThis && (
        <div
          className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          role="status"
        >
          <span
            className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-amber-300 border-t-amber-800"
            aria-hidden="true"
          />
          Researching this branch…
        </div>
      )}
      {isExpandingOther && (
        <div
          className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          role="status"
        >
          Researching another branch…
        </div>
      )}

      {expansionError && (
        <div
          className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          <p>{expansionError}</p>
          {onRetryExpansion && (
            <button
              type="button"
              onClick={onRetryExpansion}
              disabled={controlsDisabled}
              className="mt-2 rounded-lg bg-moss px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Retry
            </button>
          )}
        </div>
      )}

      <div className="mt-4">
        <SuggestedQuestions
          questions={selectedNode.suggested_questions}
          onPick={handlePickSuggested}
          disabled={controlsDisabled}
        />
      </div>

      <div className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Explanation and key points
          </h3>
          {selectedNode.explanation && (
            <SpeakerButton
              text={selectedNode.explanation}
              languageCode={workspace.language_code}
              speaker={workspace.tts_speaker}
              workspaceId={workspace.id}
            />
          )}
        </div>
        {selectedNode.explanation ? (
          <div className="mt-2">
            <MarkdownText text={selectedNode.explanation} />
          </div>
        ) : (
          <div className="mt-2 rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3 py-3 text-sm text-stone-500">
            Explanation and key points will appear here after you explore this branch.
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

      {!explored && (
        <button
          type="button"
          onClick={() => onExpand(selectedNode.id)}
          disabled={controlsDisabled}
          className="mt-4 w-full rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isExpandingThis ? 'Researching…' : 'Explore this branch'}
        </button>
      )}

      {explored && hasChildren && (
        <p className="mt-4 text-xs text-stone-500">
          Go deeper by exploring a child branch or asking a follow-up question.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-4">
        <label
          htmlFor="follow-up-question"
          className="text-xs font-semibold uppercase tracking-wide text-stone-500"
        >
          Follow-up question
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="follow-up-question"
            ref={inputRef}
            type="text"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            disabled={controlsDisabled}
            placeholder={`Ask about ${selectedNode.title}…`}
            className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-ink placeholder:text-stone-400 focus:border-moss focus:outline-none focus:ring-1 focus:ring-moss disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-400"
          />
          <button
            type="submit"
            disabled={controlsDisabled || !question.trim()}
            className="rounded-lg border border-moss px-3 py-2 text-sm font-semibold text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            Ask
          </button>
        </div>
      </form>

      <button
        type="button"
        onClick={onClearSelection}
        className="mt-4 text-xs font-medium text-moss hover:underline"
      >
        ← Back to workspace overview
      </button>

      {recap && <RecapCard recap={recap} workspace={workspace} />}

      {showChat && (
        <ChatPanel
          workspace={workspace}
          messages={messages}
          selectedNode={selectedNode}
          onClearNodeContext={onClearNodeContext}
          disabled={chatDisabled}
          onRefresh={onRefreshChat}
        />
      )}
    </aside>
  )
}
