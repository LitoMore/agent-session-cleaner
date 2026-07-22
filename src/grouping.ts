import path from "node:path"
import type { AgentSession, GroupMode, GroupRef, ProviderId } from "./domain.js"
import { NodeCommandRunner, type CommandRunner } from "./lib/process.js"

export interface SessionGroup {
  key: string
  mode: GroupMode
  ref: GroupRef
  sessions: AgentSession[]
  updatedAt?: number
  sizeBytes?: number
  orphanCount: number
  activeCount: number
}

export async function enrichSessionGroups(
  sessions: AgentSession[],
  runner: CommandRunner = new NodeCommandRunner(),
): Promise<AgentSession[]> {
  const directories = [...new Set(sessions.map((session) => session.directory).filter((value): value is string => Boolean(value)))]
  const repositories = new Map<string, GroupRef | undefined>()

  await Promise.all(
    directories.map(async (directory) => {
      repositories.set(directory, await detectRepository(directory, runner))
    }),
  )

  return sessions.map((session) => {
    const folder = session.directory ? pathRef(session.directory) : unknownRef("folder")
    const project = projectRef(session)
    const repo = (session.directory && repositories.get(session.directory)) || unknownRef("repo")
    return { ...session, groups: { project, repo, folder } }
  })
}

export function groupSessions(sessions: AgentSession[], mode: GroupMode): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const session of sessions) {
    const ref = session.groups?.[mode] ?? unknownRef(mode)
    const key = `${mode}:${ref.id}`
    const existing = groups.get(key) ?? {
      key,
      mode,
      ref,
      sessions: [],
      updatedAt: undefined,
      sizeBytes: undefined,
      orphanCount: 0,
      activeCount: 0,
    }
    existing.sessions.push(session)
    existing.updatedAt = Math.max(existing.updatedAt ?? 0, session.updatedAt ?? session.createdAt ?? 0) || undefined
    if (session.sizeBytes !== undefined) existing.sizeBytes = (existing.sizeBytes ?? 0) + session.sizeBytes
    if (session.directoryExists === false) existing.orphanCount += 1
    if (session.status === "active") existing.activeCount += 1
    groups.set(key, existing)
  }
  return [...groups.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

export function equivalentGroupings(sessions: AgentSession[], left: GroupMode, right: GroupMode): boolean {
  if (sessions.length === 0) return false
  const leftGroups = groupingSignatures(groupSessions(sessions, left))
  const rightGroups = groupingSignatures(groupSessions(sessions, right))
  if (leftGroups.size !== rightGroups.size) return false
  for (const [members, ref] of leftGroups) {
    const other = rightGroups.get(members)
    if (!other || other.label !== ref.label || other.path !== ref.path) return false
  }
  return true
}

function groupingSignatures(groups: SessionGroup[]): Map<string, GroupRef> {
  return new Map(groups.map((group) => [
    group.sessions.map((session) => `${session.provider}:${session.id}`).sort().join("\u0000"),
    group.ref,
  ]))
}

function projectRef(session: AgentSession): GroupRef {
  const nativeId =
    stringMetadata(session, "projectId") ??
    stringMetadata(session, "projectKey") ??
    session.directory ??
    `${session.provider}:unknown-project`
  return {
    id: nativeId,
    label: session.directory ? path.basename(session.directory) || session.directory : shorten(nativeId),
    path: session.directory,
  }
}

async function detectRepository(directory: string, runner: CommandRunner): Promise<GroupRef | undefined> {
  const command = ["git", "-C", directory, "rev-parse", "--path-format=absolute", "--git-common-dir"]
  try {
    const result = await runner.run(command, { timeoutMs: 2_000 })
    if (result.exitCode !== 0) return undefined
    const commonDirectory = result.stdout.trim().split("\n").at(-1)
    if (!commonDirectory || !path.isAbsolute(commonDirectory)) return undefined
    const root = path.basename(commonDirectory) === ".git" ? path.dirname(commonDirectory) : commonDirectory
    return pathRef(root)
  } catch {
    return undefined
  }
}

function pathRef(value: string): GroupRef {
  return { id: value, label: path.basename(value) || value, path: value }
}

function unknownRef(mode: GroupMode): GroupRef {
  return { id: `unknown-${mode}`, label: mode === "repo" ? "Unknown repository" : `Unknown ${mode}` }
}

function stringMetadata(session: AgentSession, key: string): string | undefined {
  const value = session.metadata?.[key]
  return typeof value === "string" && value ? value : undefined
}

function shorten(value: string): string {
  return value.length > 32 ? `${value.slice(0, 31)}…` : value
}

export function providerSummary(sessions: AgentSession[], provider: ProviderId) {
  const matching = sessions.filter((session) => session.provider === provider)
  const knownSizes = matching.flatMap((session) => session.sizeBytes === undefined ? [] : [session.sizeBytes])
  return {
    sessions: matching,
    count: matching.length,
    orphanCount: matching.filter((session) => session.directoryExists === false).length,
    activeCount: matching.filter((session) => session.status === "active").length,
    sizeBytes: knownSizes.length > 0 ? knownSizes.reduce((total, size) => total + size, 0) : undefined,
    updatedAt: matching.reduce<number | undefined>((latest, session) => {
      const value = session.updatedAt ?? session.createdAt
      return value === undefined ? latest : Math.max(latest ?? 0, value)
    }, undefined),
  }
}
