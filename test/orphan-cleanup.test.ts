import { describe, expect, test } from "vitest"
import type { AgentSession, BulkDeletePlan, DeletePlan, GroupMode, ProviderId, SessionProvider } from "../src/domain"
import { executeOrphanCleanup, planOrphanCleanup } from "../src/orphan-cleanup"

function session(provider: ProviderId, id: string, options: { orphaned?: boolean; active?: boolean } = {}): AgentSession {
  return {
    provider,
    id,
    title: id,
    directory: `/tmp/${id}`,
    directoryExists: options.orphaned === false,
    status: options.active ? "active" : "inactive",
    archived: false,
  }
}

function provider(id: ProviderId, label: string, options: { risky?: boolean } = {}): SessionProvider {
  return {
    id,
    label,
    async list() { return [] },
    planDelete(item): DeletePlan {
      return { provider: id, sessionId: item.id, supported: true, description: "delete", cascadesToChildren: false }
    },
    async delete() {},
    planBulkDelete(items): BulkDeletePlan {
      return {
        provider: id,
        sessionIds: items.map((item) => item.id),
        supported: true,
        commands: items.map((item) => [label.toLowerCase(), "delete", item.id]),
        description: "delete orphaned sessions",
        cascadesToChildren: true,
        mayDeleteAdditionalData: options.risky ?? false,
      }
    },
    async deleteBulk(_items: AgentSession[], _mode: GroupMode) {},
  }
}

describe("orphan cleanup", () => {
  test("plans only safe inactive orphaned sessions", () => {
    const sessions = [
      session("codex", "safe"),
      session("claude", "risky"),
      session("opencode", "active", { active: true }),
      session("codex", "existing", { orphaned: false }),
    ]
    const plan = planOrphanCleanup(sessions, [
      provider("codex", "Codex"),
      provider("claude", "Claude Code", { risky: true }),
      provider("opencode", "OpenCode"),
    ])

    expect(plan.candidateCount).toBe(3)
    expect(plan.runnableCount).toBe(1)
    expect(plan.blockedCount).toBe(2)
    expect(plan.commands).toEqual([["codex", "delete", "safe"]])
    expect(plan.blockedProviders).toEqual(["Claude Code", "OpenCode"])
  })

  test("never invokes a provider in demo mode", async () => {
    let calls = 0
    const safeProvider = provider("codex", "Codex")
    safeProvider.deleteBulk = async () => { calls++ }
    const plan = planOrphanCleanup([session("codex", "safe")], [safeProvider])

    const outcome = await executeOrphanCleanup({ demo: true, plan })

    expect(outcome.status).toBe("blocked")
    expect(calls).toBe(0)
  })
})
