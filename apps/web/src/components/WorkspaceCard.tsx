import { Link } from 'react-router-dom'
import { MODE_LABELS } from '../constants/languages'
import type { Workspace } from '../types'
import StatusBadge from './StatusBadge'

interface WorkspaceCardProps {
  workspace: Workspace
  active?: boolean
  variant?: 'grid' | 'compact'
  onNavigate?: () => void
  onRename: (workspace: Workspace) => void
  onDelete: (workspace: Workspace) => void
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function PencilIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
    </svg>
  )
}

export default function WorkspaceCard({
  workspace,
  active = false,
  variant = 'grid',
  onNavigate,
  onRename,
  onDelete,
}: WorkspaceCardProps) {
  const compact = variant === 'compact'
  const titleClass = compact
    ? 'line-clamp-2 text-sm font-semibold leading-snug text-ink transition group-hover:text-moss'
    : 'line-clamp-2 text-base font-semibold leading-snug text-ink transition group-hover:text-moss'
  const iconButtonClass = `inline-flex shrink-0 items-center justify-center rounded-lg transition focus:outline-none focus-visible:ring-2 ${
    compact ? 'h-8 w-8' : 'h-9 w-9'
  }`

  return (
    <article
      className={`group flex h-full flex-col rounded-2xl border transition ${
        active
          ? 'border-moss bg-leaf/20 ring-1 ring-moss/15'
          : 'border-stone-200 bg-white hover:border-green-300 hover:shadow-md hover:shadow-stone-900/5'
      }`}
    >
      <div className={`flex items-start gap-2 ${compact ? 'p-3 pb-2' : 'p-4 pb-3'}`}>
        <Link
          to={`/workspaces/${workspace.id}`}
          onClick={onNavigate}
          className="min-w-0 flex-1 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-moss/40"
        >
          <h2 className={titleClass}>{workspace.title}</h2>
          {workspace.description ? (
            <p
              className={`mt-1.5 line-clamp-2 text-stone-600 ${
                compact ? 'text-xs leading-5' : 'text-sm leading-6'
              }`}
            >
              {workspace.description}
            </p>
          ) : (
            <p className="mt-1.5 text-xs italic text-stone-400">
              No description
            </p>
          )}
        </Link>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onRename(workspace)}
            aria-label={`Rename ${workspace.title}`}
            title="Rename workspace"
            className={`${iconButtonClass} text-stone-500 hover:bg-leaf hover:text-moss focus-visible:ring-moss/40`}
          >
            <PencilIcon />
          </button>
          <button
            type="button"
            onClick={() => onDelete(workspace)}
            aria-label={`Delete ${workspace.title}`}
            title="Delete workspace"
            className={`${iconButtonClass} text-stone-400 hover:bg-red-50 hover:text-red-700 focus-visible:ring-red-300`}
          >
            <TrashIcon />
          </button>
        </div>
      </div>

      <div
        className={`mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-stone-500 ${
          compact ? 'px-3 pb-3' : 'px-4 pb-4'
        }`}
      >
        <StatusBadge status={workspace.status} />
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
          {MODE_LABELS[workspace.mode] ?? workspace.mode}
        </span>
        <span>
          {workspace.node_count}{' '}
          {workspace.node_count === 1 ? 'node' : 'nodes'}
        </span>
        <span className="ml-auto whitespace-nowrap text-[11px] text-stone-400">
          Updated {formatUpdatedAt(workspace.updated_at)}
        </span>
      </div>
    </article>
  )
}
