import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { LANGUAGE_BY_CODE, MODE_LABELS } from '../constants/languages'
import type {
  NodeRecord,
  RecapRecord,
  SourceRecord,
  Workspace,
} from '../types'
import BranchDigest from './BranchDigest'
import MarkdownText, { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'

export interface QuestionPrefill {
  nodeId: string
  question: string
  key: number
}

export interface BranchContentProps {
  workspace: Workspace
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNode: NodeRecord | null
  onClearSelection: () => void
  onExpand: (nodeId: string, question?: string) => void
  expandingNodeId?: string | null
  actionsDisabled?: boolean
  expansionError?: string | null
  onRetryExpansion?: () => void
  prefillQuestion?: QuestionPrefill | null
  onPrefillQuestion?: (nodeId: string, question: string) => void
  recap?: RecapRecord | null
}

const MAX_DEPTH = 5

export function RecapDisclosure({
  recap,
  workspace,
}: {
  recap: RecapRecord
  workspace: Workspace
}) {
  return (
    <details
      data-testid="recap-card"
      className="rounded-xl border border-leaf bg-leaf/30 px-3 py-2"
    >
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-moss">
        Recap
      </summary>
      <div className="mt-2">
        <div className="flex items-center justify-end gap-2">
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
                <li key={`${index}-${question}`}>
                  <InlineText text={question} />
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </details>
  )
}

export function SuggestedQuestions({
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
              <InlineText text={question} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function BranchContent({
  workspace,
  nodes,
  sources,
  selectedNode,
  onClearSelection,
  onExpand,
  expandingNodeId = null,
  actionsDisabled = false,
  expansionError = null,
  onRetryExpansion,
  prefillQuestion = null,
  onPrefillQuestion,
  recap = null,
}: BranchContentProps) {
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootNode = nodes.find((node) => node.depth === 0) ?? null

  useEffect(() => {
    setQuestion('')
  }, [selectedNode?.id])

  useLayoutEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0
    }
  }, [selectedNode?.id, workspace.id])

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

  const nodeSources = selectedNode
    ? sources.filter((source) => source.node_id === selectedNode.id)
    : []
  const rootSources = rootNode
    ? sources.filter((source) => source.node_id === rootNode.id)
    : []
  const explored = selectedNode ? Boolean(selectedNode.explored_at) : false
  const hasChildren = selectedNode
    ? nodes.some((node) => node.parent_id === selectedNode.id)
    : false
  const isMaxDepth = selectedNode ? selectedNode.depth >= MAX_DEPTH : false
  const isExpandingThis =
    selectedNode !== null && expandingNodeId === selectedNode.id
  const isExpandingOther =
    Boolean(expandingNodeId) && expandingNodeId !== selectedNode?.id
  const controlsDisabled = actionsDisabled || Boolean(expandingNodeId)
  const language = LANGUAGE_BY_CODE[workspace.language_code]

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
    <>
      <div
        ref={scrollRef}
        data-testid="branch-content-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {selectedNode ? (
          <div className="space-y-4">
            {isMaxDepth && (
              <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600">
                <span className="font-semibold text-stone-700">
                  Deepest level reached.
                </span>{' '}
                You can still ask follow-up questions for an explanation-only
                update.
              </div>
            )}

            {isExpandingThis && (
              <div
                className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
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
                className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                role="status"
              >
                Researching another branch…
              </div>
            )}

            {expansionError && (
              <div
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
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

            <BranchDigest
              node={selectedNode}
              sources={nodeSources}
              expanding={isExpandingThis}
              controlsDisabled={controlsDisabled}
              onExplore={onExpand}
            />

            <SuggestedQuestions
              questions={selectedNode.suggested_questions}
              onPick={handlePickSuggested}
              disabled={controlsDisabled}
            />

            {explored && hasChildren && (
              <p className="text-xs text-stone-500">
                Go deeper by exploring a child branch or asking a follow-up
                question.
              </p>
            )}

            <button
              type="button"
              onClick={onClearSelection}
              className="text-xs font-medium text-moss hover:underline"
            >
              ← Back to workspace overview
            </button>

            {recap && <RecapDisclosure recap={recap} workspace={workspace} />}
          </div>
        ) : (
          <div className="space-y-4">
            {workspace.description && (
              <p className="text-sm text-stone-600">{workspace.description}</p>
            )}
            <div className="flex flex-wrap gap-2 text-xs text-stone-600">
              <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
                {MODE_LABELS[workspace.mode] ?? workspace.mode}
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-1">
                {language
                  ? `${language.name} (${language.code})`
                  : workspace.language_code}
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-1">
                {nodes.length} {nodes.length === 1 ? 'node' : 'nodes'}
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-1">
                {sources.length} {sources.length === 1 ? 'source' : 'sources'}
              </span>
            </div>

            {rootNode && (
              <BranchDigest
                node={rootNode}
                sources={rootSources}
                controlsDisabled={controlsDisabled}
              />
            )}

            {rootNode && rootNode.suggested_questions.length > 0 && (
              <SuggestedQuestions
                questions={rootNode.suggested_questions}
                disabled={actionsDisabled}
                onPick={(picked) => {
                  onPrefillQuestion?.(rootNode.id, picked)
                }}
              />
            )}

            <p className="text-sm text-stone-500">
              Select a branch on the map to see its hook, suggested questions,
              and sources. Click the background to return to this overview.
            </p>

            {recap && <RecapDisclosure recap={recap} workspace={workspace} />}
          </div>
        )}
      </div>

      {selectedNode && (
        <footer className="shrink-0 border-t border-stone-200 px-4 py-3">
          <form onSubmit={handleSubmit}>
            <label
              htmlFor="follow-up-question"
              className="text-xs font-semibold uppercase tracking-wide text-stone-500"
            >
              Ask about this branch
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
        </footer>
      )}
    </>
  )
}
