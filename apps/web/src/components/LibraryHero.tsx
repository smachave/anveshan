interface LibraryHeroProps {
  onNewWorkspace: () => void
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

function MapPreview() {
  return (
    <div className="relative hidden lg:block" aria-hidden="true">
      <div className="absolute -right-8 -top-10 h-48 w-48 rounded-full bg-leaf blur-2xl" />
      <div className="relative mx-auto w-[340px] rounded-2xl border border-green-900/10 bg-white/80 p-5 shadow-[0_24px_60px_-30px_rgba(23,33,27,0.45)] backdrop-blur">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-moss">
            <span className="h-2 w-2 rounded-full bg-moss" />
            Learning map
          </span>
          <span className="text-[11px] text-stone-400">3 branches</span>
        </div>
        <div className="relative mt-3 h-60">
          <svg
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 300 240"
            fill="none"
          >
            <path
              d="M150 126 C 104 108, 78 72, 46 48"
              stroke="#b7cdbf"
              strokeWidth="2"
              strokeDasharray="4 5"
            />
            <path
              d="M150 126 C 196 108, 222 72, 254 48"
              stroke="#b7cdbf"
              strokeWidth="2"
              strokeDasharray="4 5"
            />
            <path
              d="M150 126 C 154 168, 122 198, 74 206"
              stroke="#b7cdbf"
              strokeWidth="2"
              strokeDasharray="4 5"
            />
          </svg>
          <div className="absolute left-0 top-2 w-24 rounded-xl border border-stone-200 bg-white px-3 py-2 shadow-sm">
            <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
              Branch
            </p>
            <p className="mt-0.5 text-xs font-semibold text-ink">Key idea</p>
          </div>
          <div className="absolute right-0 top-2 w-24 rounded-xl border border-stone-200 bg-white px-3 py-2 shadow-sm">
            <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
              Branch
            </p>
            <p className="mt-0.5 text-xs font-semibold text-ink">Example</p>
          </div>
          <div className="absolute bottom-0 left-2 w-28 rounded-xl border border-stone-200 bg-white px-3 py-2 shadow-sm">
            <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
              Branch
            </p>
            <p className="mt-0.5 text-xs font-semibold text-ink">Deep dive</p>
          </div>
          <div className="absolute left-1/2 top-1/2 w-28 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-moss px-3 py-3 text-center shadow-lg shadow-moss/20">
            <p className="text-[10px] font-medium uppercase tracking-wide text-leaf/80">
              Your topic
            </p>
            <p className="mt-0.5 text-xs font-semibold text-white">Big picture</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function LibraryHero({ onNewWorkspace }: LibraryHeroProps) {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-green-900/10 bg-gradient-to-br from-leaf via-white to-stone-100 px-6 py-8 sm:px-10 sm:py-12">
      <div
        className="pointer-events-none absolute -left-16 -top-24 h-64 w-64 rounded-full bg-white/50 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-leaf blur-3xl"
        aria-hidden="true"
      />
      <div className="relative grid items-center gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-moss">
            Your learning studio
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
            Your Library
          </h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-stone-600">
            Turn documents and curiosity into a map you can explore. Start with
            a source, follow the branches that matter, and ask questions as you
            go.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onNewWorkspace}
              className="inline-flex items-center gap-2 rounded-xl bg-moss px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-moss/20 transition hover:bg-green-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss/40 focus-visible:ring-offset-2"
            >
              <PlusIcon />
              New workspace
            </button>
            <a
              href="#how-it-works"
              className="inline-flex items-center rounded-xl border border-stone-300 bg-white/70 px-4 py-2.5 text-sm font-semibold text-stone-700 transition hover:border-green-300 hover:bg-white hover:text-moss"
            >
              See how it works
            </a>
          </div>
          <p className="mt-4 text-xs text-stone-500">
            Works with PDF, Markdown, notes, and web concepts.
          </p>
        </div>
        <MapPreview />
      </div>
    </section>
  )
}
