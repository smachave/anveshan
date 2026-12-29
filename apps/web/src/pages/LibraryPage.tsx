import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import DeleteWorkspaceDialog from '../components/DeleteWorkspaceDialog'
import HowItWorks from '../components/HowItWorks'
import LibraryHero from '../components/LibraryHero'
import NewWorkspaceModal from '../components/NewWorkspaceModal'
import RenameWorkspaceDialog from '../components/RenameWorkspaceDialog'
import WorkspaceCard from '../components/WorkspaceCard'
import { useWorkspaceLibrary } from '../hooks/useWorkspaceLibrary'
import type { Workspace } from '../types'

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export default function LibraryPage() {
  const navigate = useNavigate()
  const {
    workspaces,
    filteredWorkspaces,
    loading,
    error,
    search,
    setSearch,
    reload,
    applyWorkspaceUpdate,
    removeWorkspace,
  } = useWorkspaceLibrary()
  const [modalOpen, setModalOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<Workspace | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Workspace | null>(null)

  const hasWorkspaces = !loading && !error && workspaces.length > 0

  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-stone-50 bg-[radial-gradient(circle_at_top,_rgba(232,241,234,0.9),_transparent_38rem)]">
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-stone-50/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-base font-semibold text-moss"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-leaf text-base font-semibold text-moss">
              अ
            </span>
            Anveshan
          </Link>
          <a
            href="#how-it-works"
            className="hidden rounded-lg px-3 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-white hover:text-moss sm:inline-flex"
          >
            How it works
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pt-10 lg:px-8">
        <LibraryHero onNewWorkspace={() => setModalOpen(true)} />

        <div className="mt-12 sm:mt-14">
          <HowItWorks />
        </div>

        <section aria-labelledby="workspaces-heading" className="mt-12 sm:mt-14">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex items-center gap-2.5">
                <h2
                  id="workspaces-heading"
                  className="text-2xl font-semibold tracking-tight text-ink"
                >
                  Your workspaces
                </h2>
                {hasWorkspaces && (
                  <span className="rounded-full bg-leaf px-2.5 py-0.5 text-xs font-semibold text-moss">
                    {workspaces.length}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-sm text-stone-600">
                Pick up where you left off, or start something new.
              </p>
            </div>

            {hasWorkspaces && (
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-stone-400">
                    <SearchIcon />
                  </span>
                  <input
                    type="search"
                    aria-label="Search workspaces"
                    data-testid="workspace-search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search workspaces…"
                    className="w-full rounded-xl border border-stone-300 bg-white py-2 pl-9 pr-3 text-sm text-ink placeholder:text-stone-400 focus:border-moss focus:outline-none focus:ring-1 focus:ring-moss sm:w-64"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  aria-label="Create new workspace"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-moss/30 bg-white px-3.5 py-2 text-sm font-semibold text-moss transition hover:bg-leaf focus:outline-none focus-visible:ring-2 focus-visible:ring-moss/40"
                >
                  <PlusIcon />
                  Create new
                </button>
              </div>
            )}
          </div>

          <div className="mt-6">
            {loading && (
              <div role="status">
                <span className="sr-only">Loading workspaces…</span>
                <div
                  className="grid gap-4 md:grid-cols-2"
                  aria-hidden="true"
                >
                  {[0, 1, 2, 3].map((item) => (
                    <div
                      key={item}
                      className="animate-pulse rounded-2xl border border-stone-200 bg-white p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 space-y-2.5">
                          <div className="h-4 w-2/5 rounded bg-stone-200" />
                          <div className="h-3 w-4/5 rounded bg-stone-100" />
                          <div className="h-3 w-3/5 rounded bg-stone-100" />
                        </div>
                        <div className="flex gap-1.5">
                          <div className="h-9 w-9 rounded-lg bg-stone-100" />
                          <div className="h-9 w-9 rounded-lg bg-stone-100" />
                        </div>
                      </div>
                      <div className="mt-5 flex gap-2">
                        <div className="h-5 w-16 rounded-full bg-stone-100" />
                        <div className="h-5 w-12 rounded-full bg-stone-100" />
                        <div className="h-5 w-14 rounded-full bg-stone-100" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {error && !loading && (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
                <p className="font-semibold">Could not load your library</p>
                <p className="mt-1">{error}</p>
                <button
                  type="button"
                  onClick={() => void reload()}
                  className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-700 transition hover:bg-red-100"
                >
                  Try again
                </button>
              </div>
            )}

            {!loading && !error && workspaces.length === 0 && (
              <div className="rounded-3xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-leaf text-xl text-moss">
                  ✦
                </div>
                <h3 className="mt-4 text-lg font-semibold text-ink">
                  No workspaces yet
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-stone-600">
                  Start with a document, a concept, or both. Your first learning
                  map will appear here.
                </p>
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-moss px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-green-900"
                >
                  <PlusIcon />
                  Create a workspace
                </button>
                <p className="mt-3 text-xs text-stone-400">
                  You can rename or remove workspaces at any time.
                </p>
              </div>
            )}

            {hasWorkspaces && filteredWorkspaces.length === 0 && (
              <div className="rounded-3xl border border-stone-200 bg-white px-6 py-10 text-center">
                <p className="text-sm font-medium text-ink">
                  No workspaces match “{search.trim()}”
                </p>
                <p className="mt-1 text-sm text-stone-500">
                  Try a different title or description.
                </p>
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="mt-4 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-semibold text-stone-700 transition hover:bg-stone-50"
                >
                  Clear search
                </button>
              </div>
            )}

            {hasWorkspaces && filteredWorkspaces.length > 0 && (
              <ul className="grid gap-4 md:grid-cols-2">
                {filteredWorkspaces.map((workspace) => (
                  <li key={workspace.id}>
                    <WorkspaceCard
                      workspace={workspace}
                      onRename={setRenameTarget}
                      onDelete={setDeleteTarget}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>

      <NewWorkspaceModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(workspaceId) => {
          setModalOpen(false)
          navigate(`/workspaces/${workspaceId}`)
        }}
      />
      <RenameWorkspaceDialog
        workspace={renameTarget}
        onClose={() => setRenameTarget(null)}
        onRenamed={(updated) => {
          applyWorkspaceUpdate(updated)
          setRenameTarget(null)
        }}
      />
      <DeleteWorkspaceDialog
        workspace={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(workspaceId) => {
          removeWorkspace(workspaceId)
          setDeleteTarget(null)
        }}
      />
    </div>
  )
}
