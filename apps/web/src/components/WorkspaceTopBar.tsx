import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { LANGUAGES } from '../constants/languages'
import type {
  DocumentRecord,
  NodeRecord,
  Workspace,
  WorkspaceEventRecord,
} from '../types'
import StatusBadge from './StatusBadge'

interface WorkspaceTopBarProps {
  workspace: Workspace
  nodes: NodeRecord[]
  documents: DocumentRecord[]
  notices: WorkspaceEventRecord[]
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onLanguageChange: (languageCode: string) => void
  languageUpdating?: boolean
  languageError?: string | null
  chatOpen?: boolean
  onToggleChat?: () => void
  chatDisabled?: boolean
  onAddSource?: () => void
  addSourceDisabled?: boolean
  onRecap?: () => void
  recapDisabled?: boolean
  recapLoading?: boolean
  onDelete?: () => void
  deleteDisabled?: boolean
}

export default function WorkspaceTopBar({
  workspace,
  nodes,
  documents,
  notices,
  sidebarOpen,
  onToggleSidebar,
  onLanguageChange,
  languageUpdating = false,
  languageError = null,
  chatOpen = false,
  onToggleChat,
  chatDisabled = false,
  onAddSource,
  addSourceDisabled = false,
  onRecap,
  recapDisabled = false,
  recapLoading = false,
  onDelete,
  deleteDisabled = false,
}: WorkspaceTopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuPanelRef = useRef<HTMLDivElement | null>(null)
  const explored = nodes.filter((node) => Boolean(node.explored_at)).length
  const total = nodes.length
  const recapUnavailable = recapDisabled || explored === 0 || !onRecap
  const recapTitle =
    explored === 0
      ? 'Explore a branch first to create a recap'
      : recapDisabled
        ? 'Wait for the current job to finish'
        : 'Create a recap of the branches you have explored'

  useEffect(() => {
    if (!menuOpen) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node
      const insideMenu =
        (menuRef.current?.contains(target) ?? false) ||
        (menuPanelRef.current?.contains(target) ?? false)
      if (!insideMenu) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousedown', handleMouseDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousedown', handleMouseDown)
    }
  }, [menuOpen])

  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stone-200 bg-white/90 px-3 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          data-testid="sidebar-toggle"
          aria-label="Toggle workspaces"
          aria-expanded={sidebarOpen}
          onClick={onToggleSidebar}
          className="rounded-lg px-2 py-1 text-base text-stone-600 transition hover:bg-stone-100"
        >
          ☰
        </button>
        <Link
          to="/"
          className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-moss"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-leaf text-sm">
            अ
          </span>
          <span className="hidden sm:inline">Anveshan</span>
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold text-ink">
          {workspace.title}
        </h1>
        <StatusBadge status={workspace.status} testId="workspace-status" />
      </div>

      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span
          className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600"
          data-testid="explore-progress"
        >
          {explored} / {total} explored
        </span>

        <label className="flex shrink-0 items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1">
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

        {languageUpdating && (
          <span className="shrink-0 text-xs text-stone-500" role="status">
            Updating language…
          </span>
        )}

        <button
          type="button"
          data-testid="ask-button"
          aria-label="Ask"
          aria-pressed={chatOpen}
          onClick={onToggleChat}
          disabled={chatDisabled || !onToggleChat}
          title={
            chatDisabled
              ? 'Wait for the map to be ready'
              : 'Ask about this map'
          }
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400 ${
            chatOpen
              ? 'border-moss bg-leaf text-moss'
              : 'border-moss/40 bg-white text-moss hover:bg-leaf'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="hidden sm:inline">Ask</span>
        </button>
        <button
          type="button"
          onClick={onAddSource}
          disabled={addSourceDisabled || !onAddSource}
          title={
            addSourceDisabled
              ? 'Wait for the current job to finish'
              : 'Add a document to this workspace'
          }
          className="shrink-0 whitespace-nowrap rounded-lg border border-moss/40 bg-white px-2.5 py-1.5 text-xs font-semibold text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
        >
          Add source
        </button>
        <button
          type="button"
          onClick={onRecap}
          disabled={recapUnavailable || recapLoading}
          title={recapTitle}
          data-testid="recap-button"
          className="shrink-0 whitespace-nowrap rounded-lg border border-moss/40 bg-white px-2.5 py-1.5 text-xs font-semibold text-moss transition hover:bg-leaf disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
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
          aria-label="Delete workspace"
          className="shrink-0 rounded-lg border border-red-200 bg-white p-1.5 text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
          </svg>
        </button>

        <div className="shrink-0" ref={menuRef}>
          <button
            type="button"
            data-testid="workspace-menu"
            aria-label="Workspace menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="rounded-lg px-2 py-1 text-base text-stone-600 transition hover:bg-stone-100"
          >
            ⋯
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          ref={menuPanelRef}
          data-testid="workspace-menu-panel"
          className="absolute right-3 top-full z-40 mt-2 max-h-[70vh] w-80 overflow-y-auto rounded-xl border border-stone-200 bg-white p-3 text-sm shadow-xl"
        >
          {documents.length > 0 && (
            <section>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                Documents ({documents.length})
              </h2>
              <ul className="mt-2 space-y-2">
                {documents.map((document) => (
                  <li
                    key={document.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 truncate font-medium text-ink">
                      {document.filename}
                    </span>
                    <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                      {document.status}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {notices.length > 0 && (
            <section className={documents.length > 0 ? 'mt-4' : ''}>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                Notices
              </h2>
              <ul className="mt-2 space-y-2 text-sm text-stone-600">
                {notices.map((notice) => (
                  <li key={notice.id} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-moss" />
                    <span>{notice.message}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {documents.length === 0 && notices.length === 0 && (
            <p className="text-sm text-stone-500">Nothing here yet.</p>
          )}
        </div>
      )}

      {languageError && (
        <p
          className="absolute left-1/2 top-12 z-40 -translate-x-1/2 rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-xs text-red-700 shadow-sm"
          role="alert"
        >
          {languageError}
        </p>
      )}
    </header>
  )
}
