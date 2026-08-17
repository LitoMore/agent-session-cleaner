import {DatabaseSync} from "node:sqlite"
import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, SessionProvider } from "../domain.js"
import { pathExists } from "../lib/files.js"
import { NodeCommandRunner, commandError, type CommandRunner } from "../lib/process.js"


// Manually inspect the database schema of OpenCode, and then create corresponding sessionRow and sizeRow objects based on that schema.
// sqlite3 "$(opencode db path)" ".schema session"
// CREATE TABLE `session` (
//           `id` text PRIMARY KEY,
//           `project_id` text NOT NULL,
//           `workspace_id` text,
//           `parent_id` text,
//           `slug` text NOT NULL,
//           `directory` text NOT NULL,
//           `path` text,
//           `title` text NOT NULL,
//           `version` text NOT NULL,
//           `share_url` text,
//           `summary_additions` integer,
//           `summary_deletions` integer,
//           `summary_files` integer,
//           `summary_diffs` text,
//           `metadata` text,
//           `cost` real DEFAULT 0 NOT NULL,
//           `tokens_input` integer DEFAULT 0 NOT NULL,
//           `tokens_output` integer DEFAULT 0 NOT NULL,
//           `tokens_reasoning` integer DEFAULT 0 NOT NULL,
//           `tokens_cache_read` integer DEFAULT 0 NOT NULL,
//           `tokens_cache_write` integer DEFAULT 0 NOT NULL,
//           `revert` text,
//           `permission` text,
//           `agent` text,
//           `model` text,
//           `time_created` integer NOT NULL,
//           `time_updated` integer NOT NULL,
//           `time_compacting` integer,
//           `time_archived` integer,
//           CONSTRAINT `fk_session_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON DELETE CASCADE
//         );
// CREATE INDEX `session_project_idx` ON `session` (`project_id`);
// CREATE INDEX `session_workspace_idx` ON `session` (`workspace_id`);
// CREATE INDEX `session_parent_idx` ON `session` (`parent_id`);
interface OpenCodeSessionRow {
  id: string
  title: string
  directory: string
  time_created: number
  time_updated: number
  project_id: string
}

interface OpenCodeSessionSizeRow {
  session_id: string
  size_bytes: number
}

const SESSION_SQL = `
SELECT
  id,
  title,
  directory,
  time_created,
  time_updated,
  project_id
FROM session
ORDER BY time_updated DESC
`.trim()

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

async function getOpenCodeDatabasePath(runner: CommandRunner): Promise<string | undefined> {
  try {
    const result = await runner.run(["opencode", "db", "path"], {
      timeoutMs: 5_000,
    })

    if (result.exitCode !== 0) {
      return undefined;
    }

    const databasePath = result.stdout.trim();

    return databasePath || undefined;
  } catch {
    return undefined;
  }
}

export class OpenCodeProvider implements SessionProvider {
  readonly id = "opencode" as const
  readonly label = "OpenCode"

  constructor(private readonly runner: CommandRunner = new NodeCommandRunner()) {}

  async list(): Promise<AgentSession[]> {
    const dbPath = await getOpenCodeDatabasePath(this.runner)

    if (!dbPath || !(await pathExists(dbPath))) {
      return []
    }

    const db = new DatabaseSync(dbPath, {
      readOnly: true,
    })

    try {
      const sessions = db.prepare(SESSION_SQL).all() as unknown as OpenCodeSessionRow[]


      const sizes = db.prepare(SESSION_SIZES_SQL).all() as unknown as OpenCodeSessionSizeRow[]

      const sizeMap = new Map(sizes.map((row) => [row.session_id, row.size_bytes]))
      return Promise.all(
        sessions.map(async (session) => ({
          provider: this.id,
          id: session.id,
          title: session.title,
          directory: session.directory,
          directoryExists: await pathExists(session.directory),
          createdAt: session.time_created,
          updatedAt: session.time_updated,
          sizeBytes: sizeMap.get(session.id),
          status: "inactive",
          archived: false,
          metadata: {
            projectId: session.project_id || undefined,
            adapter: "sqlite",
            databasePath: dbPath,
          }
        }))
      )
    }
    finally {
      db.close()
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
      description: sessions.some((session) => session.status === "active") ? "The group contains an active OpenCode session and cannot be deleted safely."
        : `Permanently deletes ${sessions.length} OpenCode sessions and their child sessions.`,
      cascadesToChildren: true,
      mayDeleteAdditionalData: false,
    }
  }

  async deleteBulk(sessions: AgentSession[], _mode: GroupMode): Promise<void> {
    for (const session of sessions) await this.delete(session)
  }
}
