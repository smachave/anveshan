import type { DocumentRecord } from '../types'

interface SourceDocumentListProps {
  documents: DocumentRecord[]
  canModify: boolean
  deletingId: string | null
  deletingDocumentId: string | null
  confirmDeleteId: string | null
  onRequestDelete: (documentId: string) => void
  onCancelDelete: () => void
  onConfirmDelete: (documentId: string) => void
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

function statusLabel(status: string): string {
  switch (status) {
    case 'uploaded':
      return 'Queued'
    case 'processing':
      return 'Processing…'
    case 'ready':
      return 'Ready'
    case 'failed':
      return 'Failed'
    default:
      return status
  }
}

function statusClass(status: string): string {
  if (status === 'ready') {
    return 'bg-leaf text-moss'
  }
  if (status === 'failed') {
    return 'bg-red-50 text-red-700'
  }
  return 'bg-amber-50 text-amber-700'
}

export default function SourceDocumentList({
  documents,
  canModify,
  deletingId,
  deletingDocumentId,
  confirmDeleteId,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: SourceDocumentListProps) {
  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        Documents ({documents.length})
      </h3>
      {documents.length === 0 ? (
        <p className="mt-2 rounded-xl border border-dashed border-stone-200 px-4 py-5 text-center text-sm text-stone-500">
          No sources yet. Add a document above to ground future answers and
          branch expansions.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {documents.map((document) => {
            const isRemoving =
              deletingId === document.id ||
              deletingDocumentId === document.id
            if (confirmDeleteId === document.id) {
              return (
                <li
                  key={document.id}
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5"
                >
                  <p className="text-sm font-medium text-ink">
                    Remove “{document.filename}” from sources?
                  </p>
                  <p className="mt-1 text-xs text-stone-600">
                    It won’t be used in future answers. Your map, branch
                    content, and chat history stay as they are.
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={onCancelDelete}
                      disabled={deletingId === document.id}
                      className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => onConfirmDelete(document.id)}
                      disabled={!canModify || deletingId === document.id}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {deletingId === document.id
                        ? 'Removing…'
                        : 'Remove source'}
                    </button>
                  </div>
                </li>
              )
            }
            return (
              <li
                key={document.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">
                    {document.filename}
                  </p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {formatFileSize(document.size_bytes)} ·{' '}
                    {statusLabel(document.status)}
                  </p>
                  {document.status === 'failed' && document.error_message && (
                    <p className="mt-1 text-xs text-red-700">
                      {document.error_message}
                    </p>
                  )}
                </div>
                {isRemoving ? (
                  <span
                    className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600"
                    role="status"
                  >
                    Removing…
                  </span>
                ) : (
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${statusClass(document.status)}`}
                    >
                      {statusLabel(document.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRequestDelete(document.id)}
                      disabled={!canModify}
                      aria-label={`Remove ${document.filename}`}
                      title={
                        canModify
                          ? 'Remove source'
                          : 'Wait for the current job to finish'
                      }
                      className="rounded-lg border border-red-200 p-1.5 text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        className="h-3.5 w-3.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        aria-hidden="true"
                      >
                        <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
                      </svg>
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
