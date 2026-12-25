import { useRef, useState, type DragEvent } from 'react'
import { addDocument } from '../api/client'
import type { AddDocumentResponse } from '../types'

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
const ACCEPT_ATTR = ACCEPTED_EXTENSIONS.join(',')
const MAX_BYTES = 20 * 1024 * 1024

interface AddSourceModalProps {
  workspaceId: string
  open: boolean
  onClose: () => void
  onUploaded: (response: AddDocumentResponse) => void
}

function validateFile(file: File): string | null {
  const lower = file.name.toLowerCase()
  const allowed = ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension))
  if (!allowed) {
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

export default function AddSourceModal({
  workspaceId,
  open,
  onClose,
  onUploaded,
}: AddSourceModalProps) {
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  if (!open) {
    return null
  }

  function chooseFile(nextFile: File | null) {
    if (!nextFile) {
      return
    }
    const validationError = validateFile(nextFile)
    if (validationError) {
      setError(validationError)
      setFile(null)
      return
    }
    setError(null)
    setFile(nextFile)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (uploading) {
      return
    }
    const dropped = event.dataTransfer.files?.[0] ?? null
    chooseFile(dropped)
  }

  async function handleUpload() {
    if (!file || uploading) {
      return
    }
    setUploading(true)
    setError(null)
    try {
      const response = await addDocument(workspaceId, file)
      setFile(null)
      setUploading(false)
      onUploaded(response)
    } catch (err) {
      setUploading(false)
      setError(err instanceof Error ? err.message : 'Could not upload the document.')
    }
  }

  function handleClose() {
    if (uploading) {
      return
    }
    setFile(null)
    setError(null)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-source-title"
        className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl"
        data-testid="add-source-modal"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="add-source-title" className="text-lg font-semibold text-ink">
              Add a source
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              The new document will be available for future questions and
              expansions. Your map will not be rebuilt.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading}
            className="rounded-lg px-2 py-1 text-sm text-stone-500 hover:bg-stone-100 disabled:opacity-60"
            aria-label="Close add source dialog"
          >
            ✕
          </button>
        </div>

        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
          className="mt-4 rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center"
        >
          <p className="text-sm text-stone-600">
            Drag and drop a document here, or
          </p>
          <label className="mt-2 inline-block cursor-pointer rounded-lg border border-moss px-3 py-1.5 text-sm font-semibold text-moss transition hover:bg-leaf">
            Choose a file
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT_ATTR}
              className="sr-only"
              aria-label="Choose a document"
              disabled={uploading}
              onChange={(event) => {
                chooseFile(event.target.files?.[0] ?? null)
                event.target.value = ''
              }}
            />
          </label>
          <p className="mt-2 text-xs text-stone-500">
            PDF, TXT, Markdown, DOCX, PPTX, EPUB, HTML, or RTF · max 20 MB
            (4 MB on the hosted demo)
          </p>
        </div>

        {file && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2 text-sm">
            <span className="min-w-0 truncate font-medium text-ink">
              {file.name}
            </span>
            <span className="shrink-0 text-xs text-stone-500">
              {(file.size / 1024).toFixed(1)} KB
            </span>
          </div>
        )}

        {uploading && (
          <div className="mt-3" role="status">
            <p className="text-sm text-stone-600">Uploading…</p>
            <div
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-stone-200"
              role="progressbar"
              aria-label="Upload progress"
            >
              <div className="h-full w-1/2 animate-pulse rounded-full bg-moss" />
            </div>
          </div>
        )}

        {error && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleUpload()}
            disabled={!file || uploading}
            className="rounded-lg bg-moss px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? 'Uploading…' : 'Upload source'}
          </button>
        </div>
      </div>
    </div>
  )
}
