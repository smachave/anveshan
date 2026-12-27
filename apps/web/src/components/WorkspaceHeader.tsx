import { LANGUAGES, MODE_LABELS } from '../constants/languages'
import type { NodeRecord, Workspace } from '../types'
import StatusBadge from './StatusBadge'

interface WorkspaceHeaderProps {
  workspace: Workspace
  nodes: NodeRecord[]
  onLanguageChange: (languageCode: string) => void
  languageUpdating?: boolean
  languageError?: string | null
  onAddSource?: () => void
  addSourceDisabled?: boolean
  onRecap?: () => void
  recapDisabled?: boolean
  recapLoading?: boolean
  onDelete?: () => void
  deleteDisabled?: boolean
}

export default function WorkspaceHeader({
  workspace,
  nodes,
  onLanguageChange,
  languageUpdating = false,
  languageError = null,
  onAddSource,
  addSourceDisabled = false,
  onRecap,
  recapDisabled = false,
  recapLoading = false,
  onDelete,
  deleteDisabled = false,
}: WorkspaceHeaderProps) {
  const explored = nodes.filter((node) => Boolean(node.explored_at)).length
  const total = nodes.length
  const recapUnavailable = recapDisabled || explored === 0 || !onRecap
  const recapTitle =
    explored === 0
      ? 'Explore a branch first to create a recap'
      : recapDisabled
        ? 'Wait for the current job to finish'
        : 'Create a recap of the branches you have explored'

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-ink">{workspace.title}</h1>
            <StatusBadge status={workspace.status} testId="workspace-status" />
          </div>
          {workspace.description && (
            <p className="mt-1 max-w-2xl text-sm text-stone-600">
              {workspace.description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddSource}
            disabled={addSourceDisabled || !onAddSource}
            title={
              addSourceDisabled
                ? 'Wait for the current job to finish'
                : 'Add a document to this workspace'
            }
            className="rounded-lg border border-moss/40 bg-white px-3 py-1.5 text-xs font-semibold text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            Add source
          </button>
          <button
            type="button"
            onClick={onRecap}
            disabled={recapUnavailable || recapLoading}
            title={recapTitle}
            data-testid="recap-button"
            className="rounded-lg border border-moss/40 bg-white px-3 py-1.5 text-xs font-semibold text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            {recapLoading ? 'Creating recap…' : 'Recap'}
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={deleteDisabled || !onDelete}
            title={
              deleteDisabled
                ? 'Wait for the current job to finish'
                : 'Delete this workspace'
            }
            data-testid="delete-workspace-button"
            className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
          >
            Delete
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-stone-600">
        <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
          {MODE_LABELS[workspace.mode] ?? workspace.mode}
        </span>
        <label className="flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1">
          <span className="sr-only">Language</span>
          <select
            aria-label="Language"
            value={workspace.language_code}
            disabled={languageUpdating}
            onChange={(event) => onLanguageChange(event.target.value)}
            className="rounded bg-transparent text-xs font-medium text-stone-700 focus:outline-none disabled:opacity-60"
          >
            {LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.name} ({language.code})
              </option>
            ))}
          </select>
        </label>
        <span
          className="rounded-full bg-stone-100 px-2.5 py-1"
          data-testid="explore-progress"
        >
          {explored} / {total} explored
        </span>
        {languageUpdating && (
          <span className="text-stone-500" role="status">
            Updating language…
          </span>
        )}
      </div>

      {languageError && (
        <p className="mt-2 text-xs text-red-600" role="alert">
          {languageError}
        </p>
      )}
    </section>
  )
}
