import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { streamAsk } from '../api/client'
import type {
  CitationRecord,
  CitationResolution,
  MessageRecord,
  NodeRecord,
  Workspace,
} from '../types'
import CitationDetails from './CitationPopover'
import MarkdownText, { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'
import { getCitationScopeLabel, stripCiteMarkers } from './citations'
import { extractCiteIds } from './latex'
import { useVoiceRecorder } from './useVoiceRecorder'

interface ChatPanelProps {
  workspace: Workspace
  messages: MessageRecord[]
  selectedNode: NodeRecord | null
  onClearNodeContext: () => void
  disabled?: boolean
  onRefresh?: () => void
  onClose?: () => void
  open?: boolean
}

const STARTER_PROMPTS = [
  'Summarize this map',
  'What are the main themes?',
  'What should I explore next?',
]

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

function LegacySources({ citations }: { citations: CitationRecord[] }) {
  if (!citations || citations.length === 0) {
    return null
  }
  return (
    <details
      data-testid="legacy-sources"
      className="mt-2 rounded-lg border border-stone-200 bg-white px-2.5 py-2"
    >
      <summary className="cursor-pointer text-xs font-semibold text-stone-600">
        Sources ({citations.length})
      </summary>
      <ul className="mt-2 space-y-2">
        {citations.map((citation, index) => {
          const title = citation.title || citation.url || 'Source'
          const isWeb = citation.kind === 'web' && Boolean(citation.url)
          const excerpt = citation.quote ?? citation.snippet ?? null
          return (
            <li
              key={`${citation.cite_id ?? title}-${index}`}
              className="text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words font-medium text-ink">
                  {title}
                </span>
                <span className="shrink-0 rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  {citation.kind === 'web' ? 'Web' : 'Document'}
                </span>
              </div>
              {citation.location && (
                <p className="mt-0.5 text-stone-500">{citation.location}</p>
              )}
              {excerpt && (
                <blockquote className="mt-1 border-l-2 border-stone-300 pl-2 italic text-stone-600">
                  {excerpt}
                </blockquote>
              )}
              {isWeb && citation.url && (
                <a
                  href={citation.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-block font-semibold text-moss hover:underline"
                >
                  Open source
                </a>
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

export default function ChatPanel({
  workspace,
  messages,
  selectedNode,
  onClearNodeContext,
  disabled = false,
  onRefresh,
  onClose,
  open = true,
}: ChatPanelProps) {
  const [localMessages, setLocalMessages] = useState<MessageRecord[]>(messages)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [lastAttempt, setLastAttempt] = useState<{
    message: string
    nodeId: string | null
  } | null>(null)
  const [citationPopover, setCitationPopover] = useState<{
    messageId: string | null
    citeIds: string[]
    anchor: HTMLElement
  } | null>(null)
  const [excerptCache, setExcerptCache] = useState<
    Record<string, CitationResolution>
  >({})
  const inputRef = useRef<HTMLInputElement | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setLocalMessages(messages)
  }, [messages])

  useEffect(() => {
    if (!open) {
      setCitationPopover(null)
    }
  }, [open])

  useEffect(() => {
    if (messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight
    }
  }, [localMessages, streamingText, streaming])

  const voice = useVoiceRecorder({
    languageCode: workspace.language_code,
    onTranscript: (transcript) => {
      setInput((previous) =>
        previous.trim() ? `${previous.trim()} ${transcript}` : transcript,
      )
      inputRef.current?.focus()
    },
  })

  const inputDisabled = disabled || streaming
  const sendDisabled = inputDisabled || !input.trim()

  const knownCitations = useMemo(() => {
    const map = new Map<string, CitationRecord>()
    for (const message of localMessages) {
      if (message.role !== 'assistant') {
        continue
      }
      for (const citation of message.citations ?? []) {
        if (citation.cite_id && !map.has(citation.cite_id)) {
          map.set(citation.cite_id, citation)
        }
      }
    }
    return [...map.values()]
  }, [localMessages])

  const popoverCitations = useMemo(() => {
    if (!citationPopover) {
      return []
    }
    const all = new Map<string, CitationRecord>()
    for (const message of localMessages) {
      if (message.role !== 'assistant') {
        continue
      }
      for (const citation of message.citations ?? []) {
        if (citation.cite_id && !all.has(citation.cite_id)) {
          all.set(citation.cite_id, citation)
        }
      }
    }
    if (citationPopover.messageId) {
      const message = localMessages.find(
        (item) => item.id === citationPopover.messageId,
      )
      if (message) {
        const specific = new Map<string, CitationRecord>()
        for (const citation of message.citations ?? []) {
          if (citation.cite_id) {
            specific.set(citation.cite_id, citation)
          }
        }
        return citationPopover.citeIds
          .map((id) => specific.get(id) ?? all.get(id))
          .filter((citation): citation is CitationRecord => Boolean(citation))
      }
    }
    return citationPopover.citeIds
      .map((id) => all.get(id))
      .filter((citation): citation is CitationRecord => Boolean(citation))
  }, [citationPopover, localMessages])

  const handleCitationClick = useCallback(
    (messageId: string | null, citeIds: string[], anchor: HTMLElement) => {
      setCitationPopover({ messageId, citeIds, anchor })
    },
    [],
  )

  const handleExcerptResolved = useCallback(
    (key: string, resolution: CitationResolution) => {
      setExcerptCache((previous) => ({ ...previous, [key]: resolution }))
    },
    [],
  )

  const closeCitationPopover = useCallback(() => {
    setCitationPopover(null)
  }, [])

  async function sendMessage(
    messageText: string,
    nodeId: string | null,
    options: { appendUser?: boolean } = {},
  ) {
    const trimmed = messageText.trim()
    if (!trimmed || streaming || disabled) {
      return
    }
    setError(null)
    setStreaming(true)
    setStreamingText('')
    setLastAttempt({ message: trimmed, nodeId })
    if (options.appendUser !== false) {
      const optimisticId = `pending-${Date.now()}`
      setLocalMessages((previous) => [
        ...previous,
        {
          id: optimisticId,
          workspace_id: workspace.id,
          node_id: nodeId,
          role: 'user',
          content: trimmed,
          citations: [],
          created_at: new Date().toISOString(),
        },
      ])
    }
    setInput('')
    let accumulated = ''
    try {
      const done = await streamAsk(
        workspace.id,
        { message: trimmed, node_id: nodeId },
        {
          onDelta: (text) => {
            accumulated += text
            setStreamingText(accumulated)
          },
        },
      )
      const assistantMessage: MessageRecord = {
        id: done.message_id || `assistant-${Date.now()}`,
        workspace_id: workspace.id,
        node_id: nodeId,
        role: 'assistant',
        content: accumulated.trim(),
        citations: done.citations ?? [],
        created_at: new Date().toISOString(),
      }
      setLocalMessages((previous) => [...previous, assistantMessage])
      setStreamingText('')
      setStreaming(false)
      onRefresh?.()
    } catch (err) {
      setStreaming(false)
      setStreamingText('')
      setError(err instanceof Error ? err.message : 'Could not get an answer.')
      onRefresh?.()
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sendDisabled) {
      return
    }
    void sendMessage(input, selectedNode?.id ?? null)
  }

  function handleRetry() {
    if (!lastAttempt || streaming || disabled) {
      return
    }
    void sendMessage(lastAttempt.message, lastAttempt.nodeId, {
      appendUser: false,
    })
  }

  const placeholder = selectedNode
    ? `Ask about ${selectedNode.title}…`
    : 'Ask a question…'

  return (
    <section
      className="flex h-full min-h-0 flex-col bg-white"
      data-testid="chat-panel"
    >
      <header className="shrink-0 border-b border-stone-200 px-4 pb-3 pt-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">
              Ask about this map
            </h2>
            <p className="text-xs text-stone-500">Answers from your sources</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              data-testid="chat-source-scope"
              className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-600"
            >
              {getCitationScopeLabel(workspace.mode)}
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chat"
                className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100"
              >
                ×
              </button>
            )}
          </div>
        </div>
      </header>

      {selectedNode && (
        <div
          className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-leaf bg-leaf/40 px-3 py-1.5 text-xs text-moss"
          data-testid="chat-context-chip"
        >
          <span className="min-w-0 truncate">
            Asking about:{' '}
            <strong>
              <InlineText text={selectedNode.title} />
            </strong>
          </span>
          <button
            type="button"
            onClick={onClearNodeContext}
            className="shrink-0 font-semibold underline"
            aria-label="Clear node context"
          >
            Clear
          </button>
        </div>
      )}

      <div
        ref={messagesRef}
        className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3"
        data-testid="chat-messages"
      >
        {localMessages.length === 0 && !streaming && (
          <div data-testid="chat-empty-state" className="space-y-3">
            <p className="text-sm text-stone-500">
              Ask a question about this map and its sources.
            </p>
            <div className="flex flex-wrap gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={inputDisabled}
                  onClick={() =>
                    void sendMessage(prompt, selectedNode?.id ?? null)
                  }
                  className="rounded-full border border-stone-200 bg-white px-3 py-1 text-left text-xs text-stone-700 transition hover:border-moss/50 hover:bg-leaf/40 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {localMessages.map((message) => {
          if (message.role === 'user') {
            return (
              <div
                key={message.id}
                data-testid={`chat-message-${message.id}`}
                className="ml-auto max-w-[90%] whitespace-pre-wrap rounded-2xl bg-moss px-3 py-2 text-sm text-white"
              >
                {message.content}
              </div>
            )
          }
          if (message.role === 'system') {
            return (
              <div
                key={message.id}
                data-testid={`chat-message-${message.id}`}
                className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600"
              >
                {message.content}
              </div>
            )
          }
          const hasMarkers = extractCiteIds(message.content).length > 0
          const isLegacyWithSources =
            (message.citations?.length ?? 0) > 0 && !hasMarkers
          const speechText = stripCiteMarkers(message.content)
          return (
            <div
              key={message.id}
              data-testid={`chat-message-${message.id}`}
              className="max-w-[95%] rounded-2xl border border-stone-200 bg-stone-50 px-3 py-2"
            >
              <MarkdownText
                text={message.content}
                citations={message.citations}
                onCitationClick={(citeIds, anchor) =>
                  handleCitationClick(message.id, citeIds, anchor)
                }
              />
              {isLegacyWithSources && (
                <LegacySources citations={message.citations} />
              )}
              {speechText && (
                <div className="mt-2">
                  <SpeakerButton
                    text={speechText}
                    languageCode={workspace.language_code}
                    speaker={workspace.tts_speaker}
                    workspaceId={workspace.id}
                  />
                </div>
              )}
            </div>
          )
        })}
        {streaming && (
          <div
            data-testid="chat-streaming-message"
            className="max-w-[95%] rounded-2xl border border-stone-200 bg-stone-50 px-3 py-2"
          >
            {streamingText ? (
              <MarkdownText
                text={streamingText}
                citations={knownCitations}
                streaming
                onCitationClick={(citeIds, anchor) =>
                  handleCitationClick(null, citeIds, anchor)
                }
              />
            ) : (
              <p className="text-sm text-stone-500">Thinking…</p>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          className="mx-4 mb-2 shrink-0 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          <p>{error}</p>
          {lastAttempt && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={streaming || disabled}
              className="mt-2 rounded-lg bg-moss px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {voice.error && (
        <div
          className="mx-4 mb-2 shrink-0 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {voice.error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-stone-200 px-4 py-3"
      >
        <label htmlFor="chat-message-input" className="sr-only">
          Chat message
        </label>
        <div className="flex items-center gap-2">
          <input
            id="chat-message-input"
            ref={inputRef}
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            disabled={inputDisabled}
            placeholder={placeholder}
            className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-ink placeholder:text-stone-400 focus:border-moss focus:outline-none focus:ring-1 focus:ring-moss disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-400"
          />
          <button
            type="button"
            onClick={voice.toggleRecording}
            disabled={inputDisabled || voice.transcribing}
            aria-pressed={voice.recording}
            className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
              voice.recording
                ? 'border-red-300 bg-red-50 text-red-700'
                : 'border-stone-300 bg-white text-stone-700 hover:border-moss/50 hover:bg-leaf/40'
            }`}
          >
            {voice.recording
              ? `Stop recording ${formatElapsed(voice.elapsedSeconds)}`
              : voice.transcribing
                ? 'Transcribing…'
                : 'Record voice'}
          </button>
          <button
            type="submit"
            disabled={sendDisabled}
            className="shrink-0 rounded-lg bg-moss px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Send
          </button>
        </div>
      </form>

      {citationPopover && (
        <CitationDetails
          workspaceId={workspace.id}
          messageId={citationPopover.messageId}
          citations={popoverCitations}
          anchor={citationPopover.anchor}
          excerptCache={excerptCache}
          onExcerptResolved={handleExcerptResolved}
          onClose={closeCitationPopover}
        />
      )}
    </section>
  )
}
