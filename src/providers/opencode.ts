import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, SessionProvider } from "../domain.js"
import { pathExists } from "../lib/files.js"
import { NodeCommandRunner, commandError, type CommandRunner } from "../lib/process.js"

interface OpenCodeSession {
  id: string
  title?: string
  updated?: number
  created?: number
  projectId?: string
  directory?: string
}

const SESSION_SIZES_SQL = `
SELECT
  s.id AS session_id,
  length(CAST(s.id AS BLOB))
    + length(CAST(s.title AS BLOB))
    + length(CAST(s.directory AS BLOB))
    + length(CAST(COALESCE(s.summary_diffs, '') AS BLOB))
    + length(CAST(COALESCE(s.metadata, '') AS BLOB))
    + length(CAST(COALESCE(s.revert, '') AS BLOB))
    + length(CAST(COALESCE(s.permission, '') AS BLOB))
    + COALESCE((
      SELECT SUM(length(CAST(m.id AS BLOB)) + length(CAST(m.data AS BLOB)))
      FROM message m
      WHERE m.session_id = s.id
    ), 0)
    + COALESCE((
      SELECT SUM(length(CAST(p.id AS BLOB)) + length(CAST(p.data AS BLOB)))
      FROM part p
      WHERE p.session_id = s.id
    ), 0) AS size_bytes
FROM session s
`.trim()

export class OpenCodeProvider implements SessionProvider {
  readonly id = "opencode" as const
  readonly label = "OpenCode"

  constructor(private readonly runner: CommandRunner = new NodeCommandRunner()) {}

  async list(): Promise<AgentSession[]> {
    const command = ["opencode", "session", "list", "--format", "json"]
    const result = await this.runner.run(command, { timeoutMs: 15_000 })
    if (result.exitCode !== 0) throw commandError(command, result)
    const sessions = parseOpenCodeJson(result.stdout)
    const sizes = await this.loadSizes()
    return Promise.all(
      sessions.map(async (session) => ({
        provider: this.id,
        id: session.id,
        title: session.title || "Untitled OpenCode session",
        directory: session.directory,
        directoryExists: await pathExists(session.directory),
        createdAt: session.created,
        updatedAt: session.updated,
        sizeBytes: sizes.get(session.id),
        status: "inactive",
        archived: false,
        metadata: {
          projectId: session.projectId,
          adapter: "native-cli-json",
        },
      } satisfies AgentSession)),
    )
  }

  private async loadSizes(): Promise<Map<string, number>> {
    const command = ["opencode", "db", SESSION_SIZES_SQL, "--format", "tsv"]
    try {
      const result = await this.runner.run(command, { timeoutMs: 15_000 })
      return result.exitCode === 0 ? parseOpenCodeSizes(result.stdout) : new Map()
    } catch {
      return new Map()
    }
  }

  planDelete(session: AgentSession): DeletePlan {
    return {
      provider: this.id,
      sessionId: session.id,
      supported: true,
      command: ["opencode", "session", "delete", session.id],
      description: "Permanently deletes the OpenCode session, all of its data, and child sessions.",
      cascadesToChildren: true,
    }
  }

  async delete(session: AgentSession): Promise<void> {
    const command = ["opencode", "session", "delete", session.id]
    const result = await this.runner.run(command, { timeoutMs: 15_000 })
    if (result.exitCode !== 0) throw commandError(command, result)
  }

  planBulkDelete(sessions: AgentSession[]): BulkDeletePlan {
    return {
      provider: this.id,
      sessionIds: sessions.map((session) => session.id),
      supported: sessions.length > 0 && sessions.every((session) => session.status !== "active"),
      commands: sessions.map((session) => ["opencode", "session", "delete", session.id]),
      description: sessions.some((session) => session.status === "active")
        ? "The group contains an active OpenCode session and cannot be deleted safely."
        : `Permanently deletes ${sessions.length} OpenCode sessions and their child sessions.`,
      cascadesToChildren: true,
      mayDeleteAdditionalData: false,
    }
  }

  async deleteBulk(sessions: AgentSession[], _mode: GroupMode): Promise<void> {
    for (const session of sessions) await this.delete(session)
  }
}

export function parseOpenCodeJson(output: string): OpenCodeSession[] {
  const cleaned = output.replace(/\u001b\[[0-9;]*m/g, "")
  const start = cleaned.indexOf("[")
  const end = cleaned.lastIndexOf("]")
  if (start < 0 || end < start) throw new Error("OpenCode did not return a JSON session list")
  const value = JSON.parse(cleaned.slice(start, end + 1))
  if (!Array.isArray(value)) throw new Error("OpenCode session output was not an array")
  return value.filter(
    (item): item is OpenCodeSession => Boolean(item && typeof item === "object" && typeof item.id === "string"),
  )
}

export function parseOpenCodeSizes(output: string): Map<string, number> {
  const sizes = new Map<string, number>()
  const lines = output.replace(/\u001b\[[0-9;]*m/g, "").trim().split("\n")
  for (const line of lines) {
    const separator = line.lastIndexOf("\t")
    if (separator < 0) continue
    const id = line.slice(0, separator).trim()
    const size = Number(line.slice(separator + 1).trim())
    if (!id || id === "session_id" || !Number.isFinite(size) || size < 0) continue
    sizes.set(id, size)
  }
  return sizes
}
