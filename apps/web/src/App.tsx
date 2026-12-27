import { Route, Routes } from 'react-router-dom'
import LibraryPage from './pages/LibraryPage'
import WorkspacePage from './pages/WorkspacePage'

function App() {
  return (
    <Routes>
      <Route path="/" element={<LibraryPage />} />
      <Route path="/workspaces/:id" element={<WorkspacePage />} />
    </Routes>
  )
}

export default App
