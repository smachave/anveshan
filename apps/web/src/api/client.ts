import type {
  JobEnqueuedResponse,
  Workspace,
  WorkspaceCreateResponse,
  WorkspaceSnapshot,
} from '../types'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'include',
    ...init,
  })

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const data = await response.json()
      if (typeof data?.detail === 'string') {
        message = data.detail
      } else if (Array.isArray(data?.detail)) {
        message = data.detail
          .map((item: { msg?: string }) => item.msg ?? JSON.stringify(item))
          .join('; ')
      }
    } catch {
      // Keep the generic message when the body is not JSON.
    }
    throw new ApiError(message, response.status)
  }

  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

export function listWorkspaces(): Promise<Workspace[]> {
  return request<Workspace[]>('/workspaces')
}

export function createWorkspace(formData: FormData): Promise<WorkspaceCreateResponse> {
  return request<WorkspaceCreateResponse>('/workspaces', {
    method: 'POST',
    body: formData,
  })
}

export function getWorkspace(id: string): Promise<WorkspaceSnapshot> {
  return request<WorkspaceSnapshot>(`/workspaces/${id}`)
}

export function updateWorkspace(
  id: string,
  body: Partial<Pick<Workspace, 'title' | 'language_code' | 'tts_speaker'>>,
): Promise<Workspace> {
  return request<Workspace>(`/workspaces/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function deleteWorkspace(id: string): Promise<void> {
  return request<void>(`/workspaces/${id}`, { method: 'DELETE' })
}

export function retryWorkspace(id: string): Promise<JobEnqueuedResponse> {
  return request<JobEnqueuedResponse>(`/workspaces/${id}/retry`, {
    method: 'POST',
  })
}

export function expandNode(
  workspaceId: string,
  nodeId: string,
  question?: string,
): Promise<JobEnqueuedResponse> {
  const trimmed = question?.trim()
  return request<JobEnqueuedResponse>(`/workspaces/${workspaceId}/expand`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      node_id: nodeId,
      question: trimmed ? trimmed : null,
    }),
  })
}
