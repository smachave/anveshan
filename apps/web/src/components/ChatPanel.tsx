import { useEffect, useRef, useState, type FormEvent } from 'react'
import { streamAsk } from '../api/client'
import type {
  CitationRecord,
  MessageRecord,
  NodeRecord,
  Workspace,
} from '../types'
import MarkdownText, { InlineText } from './MarkdownText'
import SpeakerButton from './SpeakerButton'
import { useVoiceRecorder } from './useVoiceRecorder'

interface ChatPanelProps {
  workspace: Workspace
  messages: MessageRecord[]
  selectedNode: NodeRecord | null
  onClearNodeContext: () => void
  disabled?: boolean
  onRefresh?: () => void
  embedded?: boolean
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

function CitationChips({ citations }: { citations: CitationRecord[] }) {
  if (!citations || citations.length === 0) {
    return null
  }
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Sources">
      {citations.map((citation, index) => {
        const title = citation.title || citation.url || 'Source'
        const isWeb = citation.kind === 'web' && Boolean(citation.url)
        return (
          <li key={`${citation.cite_id ?? title}-${index}`}>
            {isWeb ? (
              <a
                href={citation.url as string}
                target="_blank"
                rel="noreferrer"
                className="inline-block max-w-full truncate rounded-full border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium text-moss hover:underline"
              >
                {title}
              </a>
            ) : (
              <span className="inline-block max-w-full truncate rounded-full border border-stone-200 bg-white px-2 py-0.5 text-[11px] text-stone-600">
                {title}
                {citation.location ? ` · ${citation.location}` : ''}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export default function ChatPanel({
  workspace,
  messages,
  selectedNode,
  onClearNodeContext,
  disabled = false,
  onRefresh,
  embedded = false,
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
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setLocalMessages(messages)
  }, [messages])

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
    ? `Ask the guide about ${selectedNode.title}…`
    : 'Ask a question…'

  return (
    <section
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col'
          : 'mt-5 border-t border-stone-200 pt-4'
      }
      data-testid="chat-panel"
    >
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Ask the guide
          </h3>
          {streaming && (
            <span className="text-xs text-stone-500" role="status">
              Thinking…
            </span>
          )}
        </div>
      )}

      {selectedNode && (
        <div
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-leaf bg-leaf/40 px-3 py-1.5 text-xs text-moss"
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
        className={
          embedded
            ? 'mt-3 flex-1 min-h-0 space-y-3 overflow-y-auto pr-1'
            : 'mt-3 max-h-80 space-y-3 overflow-y-auto pr-1'
        }
        data-testid="chat-messages"
      >
        {localMessages.length === 0 && !streaming && (
          <p className="text-sm text-stone-500">
            Ask a general question about this workspace, or select a branch to
            ask about it.
          </p>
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
          return (
            <div
              key={message.id}
              data-testid={`chat-message-${message.id}`}
              className="max-w-[95%] rounded-2xl border border-stone-200 bg-stone-50 px-3 py-2"
            >
              <MarkdownText text={message.content} />
              <CitationChips citations={message.citations} />
              {message.content.trim() && (
                <div className="mt-2">
                  <SpeakerButton
                    text={message.content}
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
              <MarkdownText text={streamingText} />
            ) : (
              <p className="text-sm text-stone-500">Thinking…</p>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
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
          className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {voice.error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-3">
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
    </section>
  )
}
