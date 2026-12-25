import { FormEvent, useRef, useState } from 'react'
import { createWorkspace } from '../api/client'
import { LANGUAGES } from '../constants/languages'
import type { WorkspaceMode } from '../types'

interface NewWorkspaceModalProps {
  open: boolean
  onClose: () => void
  onCreated: (workspaceId: string) => void
}

const ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.docx',
  '.doc',
  '.pptx',
  '.epub',
  '.html',
  '.htm',
  '.rtf',
]
const MAX_BYTES = 20 * 1024 * 1024

function validateFile(file: File): string | null {
  const lower = file.name.toLowerCase()
  if (!ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return `Unsupported file type. Allowed: ${ACCEPTED_EXTENSIONS.join(', ')}`
  }
  if (file.size === 0) {
    return 'The selected file is empty.'
  }
  if (file.size > MAX_BYTES) {
    return 'The selected file is too large (max 20 MB).'
  }
  return null
}

const MODES: { value: WorkspaceMode; label: string; hint: string }[] = [
  {
    value: 'document',
    label: 'Document',
    hint: 'Upload a book, paper, or notes. The map is grounded in your document.',
  },
  {
    value: 'web',
    label: 'Web',
    hint: 'Ask to learn a concept. The agent researches the web.',
  },
  {
    value: 'hybrid',
    label: 'Both',
    hint: 'Upload a document and allow web research for gaps.',
  },
]

export default function NewWorkspaceModal({
  open,
  onClose,
  onCreated,
}: NewWorkspaceModalProps) {
  const [mode, setMode] = useState<WorkspaceMode>('document')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [languageCode, setLanguageCode] = useState('en-IN')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  if (!open) {
    return null
  }

  const activeMode = MODES.find((item) => item.value === mode) ?? MODES[0]

  function selectMode(nextMode: WorkspaceMode) {
    setMode(nextMode)
    setError(null)
    if (nextMode === 'web') {
      setFile(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  function validate(): string | null {
    if (mode === 'document' || mode === 'hybrid') {
      if (!file) {
        return 'Please upload a document.'
      }
      const fileError = validateFile(file)
      if (fileError) {
        return fileError
      }
    }
    if (mode === 'web' && !prompt.trim()) {
      return 'Please enter a concept or prompt.'
    }
    if (!LANGUAGES.some((language) => language.code === languageCode)) {
      return 'Please choose a supported language.'
    }
    return null
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const validationError = validate()
    if (validationError) {
      setError(validationError)
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('mode', mode)
      formData.append('language_code', languageCode)
      if (title.trim()) {
        formData.append('title', title.trim())
      }
      if (prompt.trim()) {
        formData.append('prompt', prompt.trim())
      }
      if (file && mode !== 'web') {
        formData.append('file', file)
      }
      const created = await createWorkspace(formData)
      onCreated(created.workspace_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create workspace.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-workspace-title"
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="new-workspace-title" className="text-xl font-semibold text-ink">
              New workspace
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              Choose how you want to learn. You can go deeper one branch at a time.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <form className="mt-5 space-y-5" onSubmit={handleSubmit} noValidate>
          <div>
            <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Workspace mode">
              {MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={mode === item.value}
                  onClick={() => selectMode(item.value)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium transition ${
                    mode === item.value
                      ? 'border-moss bg-leaf text-moss'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-stone-500">{activeMode.hint}</p>
          </div>

          {mode !== 'web' && (
            <div>
              <label
                htmlFor="workspace-file"
                className="block text-sm font-medium text-stone-700"
              >
                Document
              </label>
              <div
                className="mt-1 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault()
                  const dropped = event.dataTransfer.files?.[0]
                  if (dropped) {
                    const fileError = validateFile(dropped)
                    if (fileError) {
                      setFile(null)
                      setError(fileError)
                    } else {
                      setFile(dropped)
                      setError(null)
                    }
                  }
                }}
              >
                <input
                  ref={fileInputRef}
                  id="workspace-file"
                  type="file"
                  className="sr-only"
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null
                    if (selected) {
                      const fileError = validateFile(selected)
                      if (fileError) {
                        setFile(null)
                        setError(fileError)
                        event.target.value = ''
                        return
                      }
                    }
                    setFile(selected)
                    setError(null)
                  }}
                />
                <label
                  htmlFor="workspace-file"
                  className="cursor-pointer text-sm font-medium text-moss hover:underline"
                >
                  {file ? 'Choose a different file' : 'Click to upload or drop a file'}
                </label>
                <p className="mt-1 text-xs text-stone-500">
                  {file ? file.name : 'PDF, TXT, Markdown, or notes'}
                </p>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="workspace-prompt"
              className="block text-sm font-medium text-stone-700"
            >
              Concept or prompt {mode === 'web' ? '' : '(optional)'}
            </label>
            <textarea
              id="workspace-prompt"
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value)
                setError(null)
              }}
              rows={3}
              placeholder={
                mode === 'web'
                  ? 'e.g. Teach me photosynthesis'
                  : 'e.g. Focus on the key arguments in chapters 1–3'
              }
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm shadow-sm focus:border-moss focus:outline-none focus:ring-2 focus:ring-leaf"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="workspace-title"
                className="block text-sm font-medium text-stone-700"
              >
                Title (optional)
              </label>
              <input
                id="workspace-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="My learning workspace"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm shadow-sm focus:border-moss focus:outline-none focus:ring-2 focus:ring-leaf"
              />
            </div>
            <div>
              <label
                htmlFor="workspace-language"
                className="block text-sm font-medium text-stone-700"
              >
                Language
              </label>
              <select
                id="workspace-language"
                value={languageCode}
                onChange={(event) => setLanguageCode(event.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-moss focus:outline-none focus:ring-2 focus:ring-leaf"
              >
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.name} ({language.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Creating…' : 'Create workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
