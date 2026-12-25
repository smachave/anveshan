import { Link, Route, Routes } from 'react-router-dom'
import LibraryPage from './pages/LibraryPage'
import WorkspacePage from './pages/WorkspacePage'

function App() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-semibold text-moss">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-leaf text-base">
              अ
            </span>
            Anveshan
          </Link>
          <span className="text-xs font-medium uppercase tracking-wide text-stone-500">
            Read more. Remember more.
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <Routes>
          <Route path="/" element={<LibraryPage />} />
          <Route path="/workspaces/:id" element={<WorkspacePage />} />
        </Routes>
      </main>
    </div>
  )
}

export default App
