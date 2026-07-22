import type { AgentSession, BulkDeletePlan, SessionProvider } from "./domain.js"
import type { DeleteOutcome } from "./deletion.js"

export interface OrphanCleanupEntry {
  provider: SessionProvider
  sessions: AgentSession[]
  plan?: BulkDeletePlan
  runnable: boolean
  reason?: string
}

export interface OrphanCleanupPlan {
  supported: boolean
  commands: string[][]
  description: string
  cascadesToChildren: boolean
  mayDeleteAdditionalData: false
  entries: OrphanCleanupEntry[]
  candidateCount: number
  runnableCount: number
  blockedCount: number
  blockedProviders: string[]
}

export function planOrphanCleanup(sessions: AgentSession[], providers: SessionProvider[]): OrphanCleanupPlan {
  const candidates = sessions.filter((session) => session.directoryExists === false)
  const entries: OrphanCleanupEntry[] = []
  let blockedCount = 0

  for (const provider of providers) {
    const providerCandidates = candidates.filter((session) => session.provider === provider.id)
    if (providerCandidates.length === 0) continue

    const inactive = providerCandidates.filter((session) => session.status !== "active")
    blockedCount += providerCandidates.length - inactive.length
    if (inactive.length === 0) {
      entries.push({
        provider,
        sessions: [],
        runnable: false,
        reason: "active sessions are excluded",
      })
      continue
    }

    const plan = provider.planBulkDelete?.(inactive, "folder")
    const runnable = Boolean(plan?.supported && provider.deleteBulk && !plan.mayDeleteAdditionalData)
    let reason: string | undefined
    if (!plan) reason = "bulk deletion is unavailable"
    else if (plan.mayDeleteAdditionalData) reason = "may remove additional provider-managed data"
    else if (!plan.supported) reason = plan.description
    else if (!provider.deleteBulk) reason = "bulk deletion cannot be executed"

    if (!runnable) blockedCount += inactive.length
    entries.push({ provider, sessions: inactive, plan, runnable, reason })
  }

  const runnableEntries = entries.filter((entry) => entry.runnable)
  const runnableCount = runnableEntries.reduce((total, entry) => total + entry.sessions.length, 0)
  const blockedProviders = entries.filter((entry) => !entry.runnable).map((entry) => entry.provider.label)
  const blockedSuffix = blockedCount > 0
    ? ` ${blockedCount} active, unsupported, or high-risk session${blockedCount === 1 ? " is" : "s are"} skipped.`
    : ""

  return {
    supported: runnableCount > 0,
    commands: runnableEntries.flatMap((entry) => entry.plan?.commands ?? []),
    description: runnableCount > 0
      ? `Deletes ${runnableCount} orphaned session${runnableCount === 1 ? "" : "s"} across ${runnableEntries.length} provider${runnableEntries.length === 1 ? "" : "s"}.${blockedSuffix}`
      : candidates.length === 0
        ? "No orphaned sessions match the current filter."
        : `No orphaned sessions can be deleted safely.${blockedSuffix}`,
    cascadesToChildren: runnableEntries.some((entry) => entry.plan?.cascadesToChildren),
    mayDeleteAdditionalData: false,
    entries,
    candidateCount: candidates.length,
    runnableCount,
    blockedCount,
    blockedProviders,
  }
}

export async function executeOrphanCleanup(options: {
  demo: boolean
  plan: OrphanCleanupPlan
}): Promise<DeleteOutcome> {
  if (!options.plan.supported) return { status: "blocked", message: options.plan.description }
  if (options.demo) return { status: "blocked", message: "Demo mode never executes orphan cleanup commands." }

  const runnable = options.plan.entries.filter((entry) => entry.runnable && entry.provider.deleteBulk)
  const settled = await Promise.allSettled(
    runnable.map((entry) => entry.provider.deleteBulk!(entry.sessions, "folder")),
  )
  let deleted = 0
  let failed = 0
  settled.forEach((outcome, index) => {
    const count = runnable[index]?.sessions.length ?? 0
    if (outcome.status === "fulfilled") deleted += count
    else failed += count
  })

  const skipped = options.plan.blockedCount + failed
  if (deleted === 0) {
    return { status: "blocked", message: `Orphan cleanup failed for ${failed} session${failed === 1 ? "" : "s"}.` }
  }
  return {
    status: "deleted",
    message: `Deleted ${deleted} orphaned session${deleted === 1 ? "" : "s"}.${skipped > 0 ? ` ${skipped} skipped or failed.` : ""}`,
  }
}
