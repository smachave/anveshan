import type {
  AddDocumentResponse,
  AskDonePayload,
  CitationResolution,
  JobEnqueuedResponse,
  TranscribeResponse,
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

async function buildApiError(response: Response): Promise<ApiError> {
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
  return new ApiError(message, response.status)
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'include',
    ...init,
  })

  if (!response.ok) {
    throw await buildApiError(response)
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

export function requestRecap(workspaceId: string): Promise<JobEnqueuedResponse> {
  return request<JobEnqueuedResponse>(`/workspaces/${workspaceId}/recap`, {
    method: 'POST',
  })
}

export function addDocument(
  workspaceId: string,
  file: File,
): Promise<AddDocumentResponse> {
  const formData = new FormData()
  formData.append('file', file)
  return request<AddDocumentResponse>(`/workspaces/${workspaceId}/documents`, {
    method: 'POST',
    body: formData,
  })
}

export function deleteDocument(
  workspaceId: string,
  documentId: string,
): Promise<JobEnqueuedResponse> {
  return request<JobEnqueuedResponse>(
    `/workspaces/${workspaceId}/documents/${documentId}`,
    { method: 'DELETE' },
  )
}

export interface AskStreamHandlers {
  onDelta?: (text: string) => void
  signal?: AbortSignal
}

export async function streamAsk(
  workspaceId: string,
  body: { message: string; node_id?: string | null },
  handlers: AskStreamHandlers = {},
): Promise<AskDonePayload> {
  const response = await fetch(`/api/workspaces/${workspaceId}/ask`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: handlers.signal,
  })
  if (!response.ok) {
    throw await buildApiError(response)
  }
  if (!response.body) {
    throw new ApiError('Streaming is not supported by this browser.', 500)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const state: { done: AskDonePayload | null; error: Error | null } = {
    done: null,
    error: null,
  }

  const processBlock = (block: string) => {
    let event = 'message'
    const dataLines: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) {
      return
    }
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
    } catch {
      return
    }
    if (event === 'delta') {
      if (typeof payload.text === 'string' && payload.text) {
        handlers.onDelta?.(payload.text)
      }
    } else if (event === 'done') {
      state.done = {
        message_id: String(payload.message_id ?? ''),
        citations: Array.isArray(payload.citations)
          ? (payload.citations as AskDonePayload['citations'])
          : [],
      }
    } else if (event === 'error') {
      state.error = new Error(
        typeof payload.message === 'string'
          ? payload.message
          : 'Tutor failed to respond.',
      )
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      buffer += decoder.decode(value, { stream: true })
      buffer = buffer.replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        processBlock(block)
        if (state.error) {
          throw state.error
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
    buffer += decoder.decode()
    buffer = buffer.replace(/\r\n/g, '\n')
    if (buffer.trim()) {
      processBlock(buffer.trim())
    }
  } finally {
    reader.releaseLock()
  }

  if (state.error) {
    throw state.error
  }
  if (!state.done) {
    throw new Error('Tutor response ended unexpectedly.')
  }
  return state.done
}

export function resolveCitation(
  workspaceId: string,
  messageId: string,
  citeId: string,
): Promise<CitationResolution> {
  return request<CitationResolution>(
    `/workspaces/${workspaceId}/messages/${messageId}/citations/${encodeURIComponent(citeId)}`,
  )
}

export function transcribeAudio(
  audio: Blob,
  filename = 'recording.webm',
  languageCode?: string,
): Promise<TranscribeResponse> {
  const formData = new FormData()
  formData.append('audio', audio, filename)
  if (languageCode) {
    formData.append('language_code', languageCode)
  }
  return request<TranscribeResponse>('/voice/transcribe', {
    method: 'POST',
    body: formData,
  })
}

export async function speakText(body: {
  text: string
  language_code: string
  speaker?: string | null
  workspace_id?: string
}): Promise<Blob> {
  const response = await fetch('/api/voice/speak', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw await buildApiError(response)
  }
  return response.blob()
}
