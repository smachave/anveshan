export type WorkspaceMode = 'document' | 'web' | 'hybrid'

export type WorkspaceStatus =
  | 'queued'
  | 'provisioning'
  | 'provisioned'
  | 'ingesting'
  | 'building_map'
  | 'ready'
  | 'error'

export interface Workspace {
  id: string
  user_id: string
  title: string
  description: string | null
  mode: WorkspaceMode
  status: WorkspaceStatus
  language_code: string
  tts_speaker: string | null
  kb_id: string | null
  builder_agent_id: string | null
  tutor_agent_id: string | null
  builder_version: number | null
  tutor_version: number | null
  session_epoch: number
  graph_version: number
  error_message: string | null
  created_at: string
  updated_at: string
  node_count: number
}

export interface DocumentRecord {
  id: string
  workspace_id: string
  filename: string
  mime_type: string
  size_bytes: number
  sha256: string
  storage_key: string
  sarvam_file_id: string | null
  status: string
  parsed_outline: unknown | null
  error_message: string | null
  created_at: string
  updated_at: string
}

export interface NodeRecord {
  id: string
  workspace_id: string
  parent_id: string | null
  title: string
  title_normalized: string
  hook: string
  summary: string | null
  explanation: string | null
  key_points: string[]
  suggested_questions: string[]
  depth: number
  sort_order: number
  origin: string
  explored_at: string | null
  created_by_job_id: string | null
  created_at: string
  updated_at: string
}

export interface SourceRecord {
  id: string
  workspace_id: string
  node_id: string | null
  kind: 'document' | 'web' | string
  title: string
  url: string | null
  document_id: string | null
  location: string | null
  quote: string | null
  verified: boolean
  created_at: string
}

export interface CitationRecord {
  cite_id?: string | null
  type?: string | null
  kind?: 'document' | 'web' | string
  title?: string
  url?: string | null
  document_id?: string | null
  location?: string | null
  quote?: string | null
  snippet?: string | null
  file_id?: string | null
  doc_id?: string | null
  collection_id?: string | null
  anchor?: string | null
  page?: string | number | null
  path?: string | null
}

export interface CitationResolution {
  cite_id: string
  kind: string
  title: string
  location: string | null
  excerpt: string | null
  excerpt_format: string | null
  source_url: string | null
  render_url: string | null
  available: boolean
}

export interface MessageRecord {
  id: string
  workspace_id: string
  node_id: string | null
  role: 'user' | 'assistant' | 'system' | string
  kind?: string | null
  content: string
  citations: CitationRecord[]
  created_at: string
}

export interface RecapRecord {
  message_id: string
  content: string
  summary: string
  recall_questions: string[]
  created_at: string
}

export interface JobRecord {
  id: string
  workspace_id: string | null
  type: string
  status: string
  payload: Record<string, unknown>
  result: Record<string, unknown> | null
  error_message: string | null
  attempts: number
  max_attempts: number
  run_after: string
  locked_at: string | null
  created_at: string
  updated_at: string
}

export interface WorkspaceEventRecord {
  id: string
  workspace_id: string
  type: string
  message: string
  created_at: string
}

export interface SarvamSessionRecord {
  id: string
  workspace_id: string
  role: string
  session_id: string
  agent_version: number | null
  status: string
  retired_reason: string | null
  seed_summary: string | null
  created_at: string
  retired_at: string | null
}

export interface WorkspaceSnapshot {
  workspace: Workspace
  documents: DocumentRecord[]
  nodes: NodeRecord[]
  sources: SourceRecord[]
  messages: MessageRecord[]
  active_job: JobRecord | null
  last_job: JobRecord | null
  notices: WorkspaceEventRecord[]
  session: SarvamSessionRecord | null
  recap: RecapRecord | null
}

export interface WorkspaceCreateResponse {
  workspace_id: string
  job_id: string
}

export interface JobEnqueuedResponse {
  job_id: string
}

export interface AddDocumentResponse {
  job_id: string
  session_will_restart: boolean
}

export interface TranscribeResponse {
  transcript: string
  language_code: string | null
}

export interface AskDonePayload {
  message_id: string
  citations: CitationRecord[]
}
