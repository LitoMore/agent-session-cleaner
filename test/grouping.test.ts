import { describe, expect, test } from "vitest"
import { demoSessions } from "../src/providers"
import { enrichSessionGroups, equivalentGroupings, groupSessions, providerSummary } from "../src/grouping"
import type { CommandRunner } from "../src/lib/process"

describe("session grouping", () => {
  test("groups demo Codex sessions by project, repository, and folder", () => {
    const codex = demoSessions().filter((session) => session.provider === "codex")
    expect(groupSessions(codex, "project")).toHaveLength(4)
    expect(groupSessions(codex, "repo")).toHaveLength(4)
    expect(groupSessions(codex, "folder")).toHaveLength(5)
  })

  test("uses git common directory to group worktrees", async () => {
    const runner: CommandRunner = {
      async run() {
        return { stdout: "/code/product/.git\n", stderr: "", exitCode: 0 }
      },
    }
    const input = demoSessions().slice(0, 2).map((session) => ({ ...session, groups: undefined }))
    const enriched = await enrichSessionGroups(input, runner)
    expect(enriched.every((session) => session.groups?.repo?.id === "/code/product")).toBe(true)
  })

  test("does not invent a repository when git lookup fails", async () => {
    const runner: CommandRunner = {
      async run() {
        return { stdout: "", stderr: "not a repository", exitCode: 128 }
      },
    }
    const [enriched] = await enrichSessionGroups([demoSessions()[0]!], runner)
    expect(enriched?.groups?.repo?.label).toBe("Unknown repository")
  })

  test("detects when project and folder render as the same grouping", () => {
    const sessions = demoSessions().slice(0, 2).map((session, index) => ({
      ...session,
      provider: "codex" as const,
      id: `same-${index}`,
      groups: {
        project: { id: `provider-project-${index}`, label: `folder-${index}`, path: `/code/folder-${index}` },
        folder: { id: `/code/folder-${index}`, label: `folder-${index}`, path: `/code/folder-${index}` },
      },
    }))
    expect(equivalentGroupings(sessions, "project", "folder")).toBe(true)
  })

  test("keeps project when it combines multiple folders", () => {
    const codex = demoSessions().filter((session) => session.provider === "codex")
    expect(equivalentGroupings(codex, "project", "folder")).toBe(false)
  })

  test("distinguishes unknown sizes from zero and sums known sizes", () => {
    const codex = demoSessions().filter((session) => session.provider === "codex")
    const unknown = codex.map((session) => ({ ...session, sizeBytes: undefined }))
    expect(providerSummary(unknown, "codex").sizeBytes).toBeUndefined()
    expect(groupSessions(unknown, "project")[0]?.sizeBytes).toBeUndefined()

    const partial = unknown.map((session, index) => ({ ...session, sizeBytes: index === 0 ? 123 : undefined }))
    expect(providerSummary(partial, "codex").sizeBytes).toBe(123)
    expect(groupSessions(partial, "project")[0]?.sizeBytes).toBe(123)
  })
})
