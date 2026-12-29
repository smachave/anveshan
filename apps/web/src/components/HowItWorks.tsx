const STEPS = [
  {
    number: '01',
    title: 'Start with something to learn',
    description:
      'Upload a PDF, Markdown file, or notes. Or describe a concept and let Anveshan research the web. You can combine both and choose the language.',
    icon: (
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M12 18v-6M9 15l3-3 3 3" />
      </svg>
    ),
  },
  {
    number: '02',
    title: 'Explore one branch at a time',
    description:
      'Open any node on your map to read a short digest. Expand the branches you are curious about and grow the map with sourced explanations.',
    icon: (
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="5" r="2.5" />
        <circle cx="5" cy="19" r="2.5" />
        <circle cx="19" cy="19" r="2.5" />
        <path d="M12 7.5v3.5M12 11l-5.5 5.5M12 11l5.5 5.5" />
      </svg>
    ),
  },
  {
    number: '03',
    title: 'Ask deeper questions',
    description:
      'Use Ask to question the tutor with inline citations. Open Sources to add or remove documents as your understanding grows.',
    icon: (
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M8 9h8M8 13h5" />
      </svg>
    ),
  },
]

export default function HowItWorks() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-24"
    >
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-moss">
          Getting started
        </p>
        <h2
          id="how-it-works-heading"
          className="mt-2 text-2xl font-semibold tracking-tight text-ink"
        >
          How Anveshan works
        </h2>
        <p className="mt-2 text-sm leading-6 text-stone-600">
          Three simple steps from a source to a map you understand.
        </p>
      </div>

      <ol className="mt-6 grid gap-4 md:grid-cols-3">
        {STEPS.map((step) => (
          <li
            key={step.number}
            className="relative flex flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-leaf text-moss">
                {step.icon}
              </span>
              <span className="text-xs font-semibold tracking-widest text-stone-300">
                {step.number}
              </span>
            </div>
            <h3 className="mt-4 text-base font-semibold text-ink">
              {step.title}
            </h3>
            <p className="mt-2 text-sm leading-6 text-stone-600">
              {step.description}
            </p>
          </li>
        ))}
      </ol>
    </section>
  )
}
