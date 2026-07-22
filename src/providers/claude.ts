import os from "node:os"
import path from "node:path"
import { readdir, stat } from "node:fs/promises"
import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, SessionProvider } from "../domain.js"
import { findStringByKeys, firstUserText, jsonLines, pathExists, readHead } from "../lib/files.js"
import { NodeCommandRunner, commandError, type CommandRunner } from "../lib/process.js"

export class ClaudeProvider implements SessionProvider {
  readonly id = "claude" as const
  readonly label = "Claude Code"

  constructor(private readonly runner: CommandRunner = new NodeCommandRunner()) {}

  async list(): Promise<AgentSession[]> {
    const claudeHome = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")
    const projectsRoot = path.join(claudeHome, "projects")
    const activeIds = await readActiveIds(path.join(claudeHome, "sessions"))
    let projectEntries
    try {
      projectEntries = await readdir(projectsRoot, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }

    const sessions: AgentSession[] = []
    for (const projectEntry of projectEntries) {
      if (!projectEntry.isDirectory()) continue
      const projectRoot = path.join(projectsRoot, projectEntry.name)
      const entries = await readdir(projectRoot, { withFileTypes: true })
      const parsed = await Promise.all(
        entries
          .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
          .map((entry) => this.transcriptToSession(path.join(projectRoot, entry.name), projectEntry.name, activeIds)),
      )
      sessions.push(...parsed)
    }
    return sessions
  }

  planDelete(session: AgentSession): DeletePlan {
    return {
      provider: this.id,
      sessionId: session.id,
      supported: false,
      command: session.directory
        ? ["claude", "project", "purge", session.directory, "--dry-run"]
        : undefined,
      description: session.directory
        ? "Claude Code does not support deleting an individual session. The alternative below previews project-wide cleanup without deleting anything."
        : "Claude Code does not support deleting an individual session, and its original project path could not be recovered safely.",
      cascadesToChildren: false,
    }
  }

  async delete(): Promise<void> {
    throw new Error("Claude Code single-session deletion is intentionally unavailable")
  }

  planBulkDelete(sessions: AgentSession[], mode: GroupMode): BulkDeletePlan {
    const directories = [...new Set(sessions.map((session) => session.directory).filter((value): value is string => Boolean(value)))]
    const hasUnknownDirectory = directories.length === 0 || sessions.some((session) => !session.directory)
    const hasActiveSession = sessions.some((session) => session.status === "active")
    const supported = !hasUnknownDirectory && !hasActiveSession && sessions.length > 0
    return {
      provider: this.id,
      sessionIds: sessions.map((session) => session.id),
      supported,
      commands: directories.map((directory) => ["claude", "project", "purge", directory, "--yes"]),
      description: hasActiveSession
        ? "The group contains an active Claude Code session and cannot be purged safely."
        : hasUnknownDirectory
          ? "Claude Code project purge requires the original directory for every session in this group."
          : `Runs Claude Code project purge for ${directories.length} ${mode} path${directories.length === 1 ? "" : "s"}. This removes all Claude state for those paths, not only the ${sessions.length} visible sessions.`,
      cascadesToChildren: false,
      mayDeleteAdditionalData: true,
    }
  }

  async deleteBulk(sessions: AgentSession[], mode: GroupMode): Promise<void> {
    const plan = this.planBulkDelete(sessions, mode)
    if (!plan.supported) throw new Error(plan.description)
    for (const command of plan.commands) {
      const result = await this.runner.run(command, { timeoutMs: 30_000 })
      if (result.exitCode !== 0) throw commandError(command, result)
    }
  }

  private async transcriptToSession(filePath: string, projectKey: string, activeIds: Set<string>): Promise<AgentSession> {
    const [head, info] = await Promise.all([readHead(filePath), stat(filePath)])
    const values = jsonLines(head)
    const id = path.basename(filePath, ".jsonl")
    const cwd = findStringByKeys(values, new Set(["cwd", "workingDirectory", "projectPath"]))
    const timestamp = findStringByKeys(values, new Set(["timestamp", "createdAt"]))
    const createdAt = timestamp ? Date.parse(timestamp) : Number.NaN
    return {
      provider: this.id,
      id,
      title: firstUserText(values) || "Untitled Claude Code session",
      directory: cwd,
      directoryExists: await pathExists(cwd),
      createdAt: Number.isFinite(createdAt) ? createdAt : info.birthtimeMs,
      updatedAt: info.mtimeMs,
      sizeBytes: info.size,
      status: activeIds.has(id) ? "active" : "inactive",
      archived: false,
      metadata: {
        projectKey,
        recordPath: filePath,
        adapter: "documented-jsonl",
      },
    }
  }
}

async function readActiveIds(sessionsRoot: string): Promise<Set<string>> {
  try {
    const entries = await readdir(sessionsRoot, { withFileTypes: true })
    return new Set(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)?.[0])
        .filter((id): id is string => Boolean(id)),
    )
  } catch {
    return new Set()
  }
}
