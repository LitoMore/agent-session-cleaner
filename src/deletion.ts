import type { AgentSession, GroupMode, SessionProvider } from "./domain.js"

export type DeleteOutcome =
  | { status: "blocked"; message: string }
  | { status: "deleted"; message: string }

export async function executeDelete(options: {
  demo: boolean
  provider: SessionProvider
  session: AgentSession
}): Promise<DeleteOutcome> {
  const plan = options.provider.planDelete(options.session)
  if (!plan.supported) return { status: "blocked", message: plan.description }
  if (options.demo) return { status: "blocked", message: "Demo mode never executes delete commands." }
  await options.provider.delete(options.session)
  return { status: "deleted", message: `${options.provider.label} session deleted.` }
}

export async function executeBulkDelete(options: {
  demo: boolean
  provider: SessionProvider
  sessions: AgentSession[]
  mode: GroupMode
}): Promise<DeleteOutcome> {
  const plan = options.provider.planBulkDelete?.(options.sessions, options.mode)
  if (!plan || !plan.supported) {
    return { status: "blocked", message: plan?.description ?? "This provider does not support group deletion." }
  }
  if (options.demo) return { status: "blocked", message: "Demo mode never executes group delete commands." }
  if (!options.provider.deleteBulk) return { status: "blocked", message: "This provider cannot execute group deletion." }
  await options.provider.deleteBulk(options.sessions, options.mode)
  return { status: "deleted", message: `${options.provider.label} group deleted.` }
}
