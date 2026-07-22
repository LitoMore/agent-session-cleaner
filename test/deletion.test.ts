import { describe, expect, test } from "vitest"
import { executeBulkDelete, executeDelete } from "../src/deletion"
import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, SessionProvider } from "../src/domain"

const session: AgentSession = {
  provider: "codex",
  id: "019bf4eb-1201-7443-8942-ff01c836dd92",
  title: "test session",
  directoryExists: true,
  status: "inactive",
  archived: false,
}

function fakeProvider(onDelete: () => void, supported = true): SessionProvider {
  return {
    id: "codex",
    label: "Codex",
    async list() {
      return [session]
    },
    planDelete(): DeletePlan {
      return {
        provider: "codex",
        sessionId: session.id,
        supported,
        description: supported ? "delete" : "unsupported",
        cascadesToChildren: false,
      }
    },
    async delete() {
      onDelete()
    },
    planBulkDelete(sessions): BulkDeletePlan {
      return {
        provider: "codex",
        sessionIds: sessions.map((item) => item.id),
        supported,
        commands: [["codex", "delete", "--force", session.id]],
        description: supported ? "delete group" : "unsupported group",
        cascadesToChildren: true,
        mayDeleteAdditionalData: false,
      }
    },
    async deleteBulk(_sessions: AgentSession[], _mode: GroupMode) {
      onDelete()
    },
  }
}

describe("delete safety", () => {
  test("executes a supported deletion without a startup permission flag", async () => {
    let calls = 0
    const outcome = await executeDelete({
      demo: false,
      provider: fakeProvider(() => calls++),
      session,
    })
    expect(outcome.status).toBe("deleted")
    expect(calls).toBe(1)
  })

  test("does not execute in demo mode", async () => {
    let calls = 0
    const outcome = await executeDelete({
      demo: true,
      provider: fakeProvider(() => calls++),
      session,
    })
    expect(outcome.status).toBe("blocked")
    expect(calls).toBe(0)
  })

  test("does not execute unsupported provider deletion", async () => {
    let calls = 0
    const outcome = await executeDelete({
      demo: false,
      provider: fakeProvider(() => calls++, false),
      session,
    })
    expect(outcome.status).toBe("blocked")
    expect(calls).toBe(0)
  })

  test("executes a supported group deletion without a startup permission flag", async () => {
    let calls = 0
    const outcome = await executeBulkDelete({
      demo: false,
      provider: fakeProvider(() => calls++),
      sessions: [session],
      mode: "project",
    })
    expect(outcome.status).toBe("deleted")
    expect(calls).toBe(1)
  })

  test("unsupported group deletion remains blocked", async () => {
    let calls = 0
    const outcome = await executeBulkDelete({
      demo: false,
      provider: fakeProvider(() => calls++, false),
      sessions: [session],
      mode: "project",
    })
    expect(outcome.status).toBe("blocked")
    expect(calls).toBe(0)
  })

  test("group deletion remains blocked in demo mode", async () => {
    let calls = 0
    const outcome = await executeBulkDelete({
      demo: true,
      provider: fakeProvider(() => calls++),
      sessions: [session],
      mode: "repo",
    })
    expect(outcome.status).toBe("blocked")
    expect(calls).toBe(0)
  })
})
