import os from "node:os"
import path from "node:path"
import { stat } from "node:fs/promises"
import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, SessionProvider } from "../domain.js"
import { compactTitle, fileSize, firstUserText, jsonLines, pathExists, readHead, walkFiles } from "../lib/files.js"
import { NodeCommandRunner, commandError, type CommandRunner } from "../lib/process.js"
import { CodexRpcClient } from "./codex-rpc.js"

interface CodexThread {
  id: string
  name?: string
  preview?: string
  cwd?: string
  path?: string
  createdAt?: number
  updatedAt?: number
  parentThreadId?: string
  status?: { type?: string }
  source?: string
}

interface ThreadListResult {
  data?: CodexThread[]
  nextCursor?: string | null
}

export class CodexProvider implements SessionProvider {
  readonly id = "codex" as const
  readonly label = "Codex"

  constructor(private readonly runner: CommandRunner = new NodeCommandRunner()) {}

  async list(): Promise<AgentSession[]> {
    try {
      return await this.listFromAppServer()
    } catch {
      return this.listFromRollouts()
    }
  }

  planDelete(session: AgentSession): DeletePlan {
    return {
      provider: this.id,
      sessionId: session.id,
      supported: true,
      command: ["codex", "delete", "--force", session.id],
      description: "Permanently deletes the Codex thread, its rollout, metadata, and spawned descendants.",
      cascadesToChildren: true,
    }
  }

  async delete(session: AgentSession): Promise<void> {
    const command = ["codex", "delete", "--force", session.id]
    const result = await this.runner.run(command, { timeoutMs: 15_000 })
    if (result.exitCode !== 0) throw commandError(command, result)
  }

  planBulkDelete(sessions: AgentSession[]): BulkDeletePlan {
    return {
      provider: this.id,
      sessionIds: sessions.map((session) => session.id),
      supported: sessions.length > 0 && sessions.every((session) => session.status !== "active"),
      commands: sessions.map((session) => ["codex", "delete", "--force", session.id]),
      description: sessions.some((session) => session.status === "active")
        ? "The group contains an active Codex session and cannot be deleted safely."
        : `Permanently deletes ${sessions.length} Codex sessions and their spawned descendants.`,
      cascadesToChildren: true,
      mayDeleteAdditionalData: false,
    }
  }

  async deleteBulk(sessions: AgentSession[], _mode: GroupMode): Promise<void> {
    for (const session of sessions) await this.delete(session)
  }

  private async listFromAppServer(): Promise<AgentSession[]> {
    const client = new CodexRpcClient()
    try {
      await client.initialize()
      const [active, archived] = await Promise.all([
        this.pageThreads(client, false),
        this.pageThreads(client, true),
      ])
      return Promise.all(
        [...active, ...archived].map(async ({ thread, archived }) => {
          const [directoryExists, sizeBytes] = await Promise.all([
            pathExists(thread.cwd),
            fileSize(thread.path),
          ])
          return {
            provider: this.id,
            id: thread.id,
            title: compactTitle(thread.name || thread.preview || "Untitled Codex session"),
            directory: thread.cwd,
            directoryExists,
            createdAt: toMilliseconds(thread.createdAt),
            updatedAt: toMilliseconds(thread.updatedAt),
            sizeBytes,
            status: thread.status?.type === "active" ? "active" : "inactive",
            archived,
            parentId: thread.parentThreadId,
            metadata: {
              source: thread.source,
              recordPath: thread.path,
              adapter: "app-server",
            },
          } satisfies AgentSession
        }),
      )
    } finally {
      client.close()
    }
  }

  private async pageThreads(client: CodexRpcClient, archived: boolean): Promise<Array<{ thread: CodexThread; archived: boolean }>> {
    const output: Array<{ thread: CodexThread; archived: boolean }> = []
    let cursor: string | null = null
    for (let page = 0; page < 100; page++) {
      const result = (await client.request("thread/list", {
        cursor,
        limit: 100,
        archived,
        sortKey: "updated_at",
        sortDirection: "desc",
        useStateDbOnly: true,
      })) as ThreadListResult
      for (const thread of result.data ?? []) output.push({ thread, archived })
      cursor = result.nextCursor ?? null
      if (!cursor) break
    }
    return output
  }

  private async listFromRollouts(): Promise<AgentSession[]> {
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")
    const activeRoot = path.join(codexHome, "sessions")
    const archivedRoot = path.join(codexHome, "archived_sessions")
    const [activeFiles, archivedFiles] = await Promise.all([
      walkFiles(activeRoot, isRollout),
      walkFiles(archivedRoot, isRollout),
    ])
    return Promise.all([
      ...activeFiles.map((filePath) => this.rolloutToSession(filePath, false)),
      ...archivedFiles.map((filePath) => this.rolloutToSession(filePath, true)),
    ])
  }

  private async rolloutToSession(filePath: string, archived: boolean): Promise<AgentSession> {
    const [head, info] = await Promise.all([readHead(filePath), stat(filePath)])
    const lines = jsonLines(head)
    const metaLine = lines.find(
      (value) => value && typeof value === "object" && (value as Record<string, unknown>).type === "session_meta",
    ) as Record<string, unknown> | undefined
    const payload = (metaLine?.payload && typeof metaLine.payload === "object"
      ? metaLine.payload
      : {}) as Record<string, unknown>
    const id = typeof payload.id === "string" ? payload.id : idFromRollout(filePath)
    const cwd = typeof payload.cwd === "string" ? payload.cwd : undefined
    const timestamp = typeof payload.timestamp === "string" ? Date.parse(payload.timestamp) : undefined
    return {
      provider: this.id,
      id,
      title: firstUserText(lines) || codexUserTitle(lines) || "Untitled Codex session",
      directory: cwd,
      directoryExists: await pathExists(cwd),
      createdAt: Number.isFinite(timestamp) ? timestamp : info.birthtimeMs,
      updatedAt: info.mtimeMs,
      sizeBytes: info.size,
      status: "unknown",
      archived,
      metadata: {
        source: typeof payload.source === "string" ? payload.source : undefined,
        cliVersion: typeof payload.cli_version === "string" ? payload.cli_version : undefined,
        recordPath: filePath,
        adapter: "rollout-fallback",
      },
    }
  }
}

function isRollout(filePath: string): boolean {
  return path.basename(filePath).startsWith("rollout-") && filePath.endsWith(".jsonl")
}

function idFromRollout(filePath: string): string {
  return path.basename(filePath, ".jsonl").match(/([0-9a-f]{8}-[0-9a-f-]{27,})$/i)?.[1] ?? path.basename(filePath, ".jsonl")
}

function codexUserTitle(values: unknown[]): string | undefined {
  for (const value of values) {
    if (!value || typeof value !== "object") continue
    const payload = (value as Record<string, unknown>).payload
    if (!payload || typeof payload !== "object") continue
    const record = payload as Record<string, unknown>
    if (record.type !== "user_message") continue
    if (typeof record.message === "string") return compactTitle(record.message)
  }
  return undefined
}

function toMilliseconds(value: number | undefined): number | undefined {
  if (value === undefined) return undefined
  return value < 10_000_000_000 ? value * 1_000 : value
}
