import type { DragEvent } from 'react'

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

interface SourceUploadSectionProps {
  file: File | null
  canModify: boolean
  lockedReason: string | null
  uploading: boolean
  onFileChange: (file: File | null) => void
  onError: (message: string | null) => void
  onUpload: () => void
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function SourceUploadSection({
  file,
  canModify,
  lockedReason,
  uploading,
  onFileChange,
  onError,
  onUpload,
}: SourceUploadSectionProps) {
  function chooseFile(nextFile: File | null) {
    if (!nextFile || !canModify) {
      return
    }
    const validationError = validateFile(nextFile)
    if (validationError) {
      onError(validationError)
      onFileChange(null)
      return
    }
    onError(null)
    onFileChange(nextFile)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (!canModify) {
      return
    }
    chooseFile(event.dataTransfer.files?.[0] ?? null)
  }

  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        Add a source
      </h3>
      {lockedReason && (
        <p className="mt-1.5 text-sm text-stone-500" role="status">
          {lockedReason}
        </p>
      )}
      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        className={`mt-2 rounded-xl border-2 border-dashed px-4 py-4 text-center ${
          canModify
            ? 'border-stone-300 bg-stone-50'
            : 'border-stone-200 bg-stone-50/60'
        }`}
      >
        <p className="text-sm text-stone-600">
          Drag and drop a document here, or
        </p>
        <label
          className={`mt-2 inline-block rounded-lg border border-moss px-3 py-1.5 text-sm font-semibold text-moss transition ${
            canModify
              ? 'cursor-pointer hover:bg-leaf'
              : 'cursor-not-allowed opacity-60'
          }`}
        >
          Choose a file
          <input
            type="file"
            accept={ACCEPT_ATTR}
            className="sr-only"
            aria-label="Choose a document"
            disabled={!canModify}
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
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{file.name}</p>
            <p className="text-xs text-stone-500">
              {formatFileSize(file.size)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onFileChange(null)
                onError(null)
              }}
              disabled={uploading}
              className="rounded-lg px-2 py-1 text-xs font-medium text-stone-600 transition hover:bg-stone-100 disabled:opacity-60"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={onUpload}
              disabled={!canModify || uploading}
              className="rounded-lg bg-moss px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? 'Uploading…' : 'Upload source'}
            </button>
          </div>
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
    </section>
  )
}
