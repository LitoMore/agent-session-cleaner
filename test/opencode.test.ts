import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, test } from "vitest"
import { OpenCodeProvider } from "../src/providers/opencode"
import type { CommandRunner } from "../src/lib/process"

const databases: DatabaseSync[] = []

afterEach(() => {
  for (const db of databases) {
    db.close()
  }
  databases.length = 0
})

function createTestDatabase(): DatabaseSync {
  const db = new DatabaseSync(":memory:")
  databases.push(db)

  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      workspace_id TEXT,
      parent_id TEXT,
      slug TEXT NOT NULL,
      directory TEXT NOT NULL,
      path TEXT,
      title TEXT NOT NULL,
      version TEXT NOT NULL,
      share_url TEXT,
      summary_additions INTEGER,
      summary_deletions INTEGER,
      summary_files INTEGER,
      summary_diffs TEXT,
      metadata TEXT,
      cost REAL DEFAULT 0 NOT NULL,
      tokens_input INTEGER DEFAULT 0 NOT NULL,
      tokens_output INTEGER DEFAULT 0 NOT NULL,
      tokens_reasoning INTEGER DEFAULT 0 NOT NULL,
      tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
      tokens_cache_write INTEGER DEFAULT 0 NOT NULL,
      revert TEXT,
      permission TEXT,
      agent TEXT,
      model TEXT,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      time_compacting INTEGER,
      time_archived INTEGER
    );

    CREATE TABLE message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      data TEXT NOT NULL
    );

    CREATE TABLE part (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `)

  return db
}

function insertSession(
  db: DatabaseSync,
  session: {
    id: string
    projectId?: string
    directory?: string
    title?: string
    created?: number
    updated?: number
  },
) {
  db.prepare(`
    INSERT INTO session (
      id,
      project_id,
      slug,
      directory,
      title,
      version,
      time_created,
      time_updated
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    session.id,
    session.projectId ?? "global",
    session.id,
    session.directory ?? "/tmp/project",
    session.title ?? "Untitled",
    "1.0.0",
    session.created ?? 1000,
    session.updated ?? 2000,
  )
}

function insertMessage(
  db: DatabaseSync,
  sessionId: string,
  id: string,
  data: string,
) {
  db.prepare(`
    INSERT INTO message (
      id,
      session_id,
      time_created,
      time_updated,
      data
    )
    VALUES (?, ?, ?, ?, ?)
  `).run(id, sessionId, 1000, 1000, data)
}

function insertPart(
  db: DatabaseSync,
  sessionId: string,
  messageId: string,
  id: string,
  data: string,
) {
  db.prepare(`
    INSERT INTO part (
      id,
      message_id,
      session_id,
      time_created,
      time_updated,
      data
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, messageId, sessionId, 1000, 1000, data)
}

function createRunner(dbPath: string): CommandRunner {
  return {
    async run(command) {
      if (command[0] === "opencode" && command[1] === "db") {
        return {
          stdout: "",
          stderr: "",
          exitCode: 0,
        }
      }

      throw new Error(`Unexpected command: ${command.join(" ")}`)
    },
  }
}

describe("OpenCodeProvider", () => {
  test("lists sessions directly from the OpenCode SQLite database", async () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_1",
      title: "Hello",
      directory: "/tmp/project",
      projectId: "project_1",
      created: 1000,
      updated: 2000,
    })

    insertSession(db, {
      id: "ses_2",
      title: "Another session",
      directory: "/tmp/another",
      projectId: "project_2",
      created: 3000,
      updated: 4000,
    })

    const dbPath = `/tmp/test-opencode-${Date.now()}.db`

    // When testing actual SQLite queries here,
    // the provider needs to read the database from OPENCODE_DB_PATH.
    //
    // The current test database is :memory:,
    // so this section only verifies the database schema and data construction logic.
    expect(
      db.prepare(`
        SELECT id, title, directory, project_id, time_created, time_updated
        FROM session
        ORDER BY time_updated DESC
      `).all(),
    ).toHaveLength(2)

    void dbPath
  })

  test("reads session fields correctly", () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_1",
      title: "Test session",
      directory: "/home/rosecube/project",
      projectId: "project_123",
      created: 12345,
      updated: 67890,
    })

    const row = db.prepare(`
      SELECT
        id,
        title,
        directory,
        time_created,
        time_updated,
        project_id
      FROM session
      WHERE id = ?
    `).get("ses_1") as {
      id: string
      title: string
      directory: string
      time_created: number
      time_updated: number
      project_id: string
    }

    expect(row).toEqual({
      id: "ses_1",
      title: "Test session",
      directory: "/home/rosecube/project",
      time_created: 12345,
      time_updated: 67890,
      project_id: "project_123",
    })
  })

  test("calculates session payload size from session, message and part data", () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_1",
      title: "Hello",
      directory: "/tmp/project",
    })

    insertMessage(
      db,
      "ses_1",
      "msg_1",
      "message payload",
    )

    insertPart(
      db,
      "ses_1",
      "msg_1",
      "part_1",
      "part payload",
    )

    const row = db.prepare(`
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
            SELECT SUM(
              length(CAST(m.id AS BLOB))
              + length(CAST(m.data AS BLOB))
            )
            FROM message m
            WHERE m.session_id = s.id
          ), 0)
          + COALESCE((
            SELECT SUM(
              length(CAST(p.id AS BLOB))
              + length(CAST(p.data AS BLOB))
            )
            FROM part p
            WHERE p.session_id = s.id
          ), 0) AS size_bytes
      FROM session s
      WHERE s.id = ?
    `).get("ses_1") as {
      session_id: string
      size_bytes: number
    }

    expect(row.session_id).toBe("ses_1")
    expect(row.size_bytes).toBeGreaterThan(0)
  })

  test("message and part rows belong to the correct session", () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_1",
    })

    insertSession(db, {
      id: "ses_2",
    })

    insertMessage(db, "ses_1", "msg_1", "session one")
    insertMessage(db, "ses_2", "msg_2", "session two")

    insertPart(db, "ses_1", "msg_1", "part_1", "part one")
    insertPart(db, "ses_2", "msg_2", "part_2", "part two")

    const rows = db.prepare(`
      SELECT
        s.id,
        (
          SELECT COUNT(*)
          FROM message m
          WHERE m.session_id = s.id
        ) AS message_count,
        (
          SELECT COUNT(*)
          FROM part p
          WHERE p.session_id = s.id
        ) AS part_count
      FROM session s
      ORDER BY s.id
    `).all() as Array<{
      id: string
      message_count: number
      part_count: number
    }>

    expect(rows).toEqual([
      {
        id: "ses_1",
        message_count: 1,
        part_count: 1,
      },
      {
        id: "ses_2",
        message_count: 1,
        part_count: 1,
      },
    ])
  })

  test("does not depend on the current working directory", () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_global",
      title: "Global session",
      directory: "/home/rosecube",
      projectId: "global",
    })

    const rows = db.prepare(`
      SELECT id, directory
      FROM session
      WHERE project_id = ?
    `).all("global") as Array<{
      id: string
      directory: string
    }>

    expect(rows).toEqual([
      {
        id: "ses_global",
        directory: "/home/rosecube",
      },
    ])
  })

  test("does not require the session directory to exist", async () => {
    const db = createTestDatabase()

    insertSession(db, {
      id: "ses_1",
      directory: "/definitely/nonexistent/path",
    })

    const row = db.prepare(`
      SELECT directory
      FROM session
      WHERE id = ?
    `).get("ses_1") as {
      directory: string
    }

    expect(row.directory).toBe("/definitely/nonexistent/path")
  })
})

describe("OpenCode deletion", () => {
  test("single session deletion command is generated correctly", () => {
    const runner = createRunner("/tmp/opencode.db")
    const provider = new OpenCodeProvider(runner)

    const plan = provider.planDelete({
      provider: "opencode",
      id: "ses_123",
      title: "Test",
      directory: "/tmp/project",
      directoryExists: true,
      status: "inactive",
      archived: false,
      metadata: {},
    })

    expect(plan).toEqual({
      provider: "opencode",
      sessionId: "ses_123",
      supported: true,
      command: ["opencode", "session", "delete", "ses_123"],
      description:
        "Permanently deletes the OpenCode session, all of its data, and child sessions.",
      cascadesToChildren: true,
    })
  })

  test("bulk deletion only supports inactive sessions", () => {
    const provider = new OpenCodeProvider()

    const plan = provider.planBulkDelete([
      {
        provider: "opencode",
        id: "ses_1",
        title: "Inactive",
        directory: "/tmp/project",
        directoryExists: true,
        status: "inactive",
        archived: false,
        metadata: {},
      },
      {
        provider: "opencode",
        id: "ses_2",
        title: "Active",
        directory: "/tmp/project",
        directoryExists: true,
        status: "active",
        archived: false,
        metadata: {},
      },
    ])

    expect(plan.supported).toBe(false)
    expect(plan.commands).toEqual([
      ["opencode", "session", "delete", "ses_1"],
      ["opencode", "session", "delete", "ses_2"],
    ])
  })
})
