import { useCallback, useEffect, useMemo, useState } from 'react'
import { listWorkspaces } from '../api/client'
import type { Workspace } from '../types'

export function useWorkspaceLibrary(enabled = true) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setWorkspaces(await listWorkspaces())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspaces.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      return
    }
    void load()
  }, [enabled, load])

  const applyWorkspaceUpdate = useCallback((updated: Workspace) => {
    setWorkspaces((current) =>
      current.map((workspace) =>
        workspace.id === updated.id
          ? {
              ...workspace,
              ...updated,
              node_count: updated.node_count ?? workspace.node_count,
            }
          : workspace,
      ),
    )
  }, [])

  const removeWorkspace = useCallback((workspaceId: string) => {
    setWorkspaces((current) =>
      current.filter((workspace) => workspace.id !== workspaceId),
    )
  }, [])

  const filteredWorkspaces = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) {
      return workspaces
    }
    return workspaces.filter(
      (workspace) =>
        workspace.title.toLowerCase().includes(query) ||
        (workspace.description ?? '').toLowerCase().includes(query),
    )
  }, [search, workspaces])

  return {
    workspaces,
    filteredWorkspaces,
    loading,
    error,
    search,
    setSearch,
    reload: load,
    applyWorkspaceUpdate,
    removeWorkspace,
  }
}
