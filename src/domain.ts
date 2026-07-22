export type ProviderId = "codex" | "claude" | "opencode"

export type SessionStatus = "active" | "inactive" | "unknown"

export type GroupMode = "project" | "repo" | "folder"

export interface GroupRef {
  id: string
  label: string
  path?: string
}

export interface AgentSession {
  provider: ProviderId
  id: string
  title: string
  directory?: string
  directoryExists: boolean | null
  createdAt?: number
  updatedAt?: number
  sizeBytes?: number
  status: SessionStatus
  archived: boolean
  parentId?: string
  groups?: Partial<Record<GroupMode, GroupRef>>
  metadata?: Record<string, string | number | boolean | null | undefined>
}

export interface DeletePlan {
  provider: ProviderId
  sessionId: string
  supported: boolean
  command?: string[]
  description: string
  cascadesToChildren: boolean
}

export interface BulkDeletePlan {
  provider: ProviderId
  sessionIds: string[]
  supported: boolean
  commands: string[][]
  description: string
  cascadesToChildren: boolean
  mayDeleteAdditionalData: boolean
}

export interface SessionProvider {
  id: ProviderId
  label: string
  list(): Promise<AgentSession[]>
  planDelete(session: AgentSession): DeletePlan
  delete(session: AgentSession): Promise<void>
  planBulkDelete?(sessions: AgentSession[], mode: GroupMode): BulkDeletePlan
  deleteBulk?(sessions: AgentSession[], mode: GroupMode): Promise<void>
}

export interface LoadResult {
  sessions: AgentSession[]
  errors: Partial<Record<ProviderId, string>>
}
