import type { AgentSession, LoadResult, ProviderId, SessionProvider } from "../domain.js"
import { ClaudeProvider } from "./claude.js"
import { CodexProvider } from "./codex.js"
import { OpenCodeProvider } from "./opencode.js"
import { enrichSessionGroups } from "../grouping.js"

export function createProviders(): SessionProvider[] {
  return [new CodexProvider(), new ClaudeProvider(), new OpenCodeProvider()]
}

export async function loadAll(providers: SessionProvider[]): Promise<LoadResult> {
  const settled = await Promise.allSettled(providers.map((provider) => provider.list()))
  const sessions: AgentSession[] = []
  const errors: Partial<Record<ProviderId, string>> = {}
  settled.forEach((result, index) => {
    const provider = providers[index]!
    if (result.status === "fulfilled") sessions.push(...result.value)
    else errors[provider.id] = errorMessage(result.reason)
  })
  const enriched = await enrichSessionGroups(sessions)
  enriched.sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
  return { sessions: enriched, errors }
}

export function demoSessions(now = Date.now()): AgentSession[] {
  const sessions: AgentSession[] = [
    {
      provider: "codex",
      id: "019bf4eb-1201-7443-8942-ff01c836dd92",
      title: "Refactor the authentication middleware",
      directory: "/Users/me/code/product",
      directoryExists: true,
      createdAt: now - 86_400_000,
      updatedAt: now - 90_000,
      sizeBytes: 2_420_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/code/product", "product", "/Users/me/code/product"),
      metadata: { source: "cli", adapter: "demo" },
    },
    {
      provider: "claude",
      id: "570f2ad2-c7b3-40e8-92e9-082adb963170",
      title: "Investigate flaky checkout tests",
      directory: "/Users/me/.worktrees/checkout-fix",
      directoryExists: false,
      createdAt: now - 12 * 86_400_000,
      updatedAt: now - 8 * 86_400_000,
      sizeBytes: 18_320_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/.worktrees/checkout-fix", "checkout", "/Users/me/code/checkout"),
      metadata: { projectKey: "checkout-worktree", adapter: "demo" },
    },
    {
      provider: "opencode",
      id: "ses_71bca9d58e22yF6yYv5R9V2gXn",
      title: "Build terminal session dashboard",
      directory: "/Users/me/code/agent-session-cleaner",
      directoryExists: true,
      createdAt: now - 7_200_000,
      updatedAt: now - 120_000,
      sizeBytes: 860_000,
      status: "active",
      archived: false,
      groups: demoGroups("/Users/me/code/agent-session-cleaner", "agent-session-cleaner", "/Users/me/code/agent-session-cleaner"),
      metadata: { projectId: "prj_agent_session_cleaner", adapter: "demo" },
    },
    {
      provider: "codex",
      id: "019bce4d-d189-7770-8e80-f2e822560952",
      title: "Upgrade dependencies and fix lint",
      directory: "/private/tmp/deleted-worktree",
      directoryExists: false,
      createdAt: now - 32 * 86_400_000,
      updatedAt: now - 28 * 86_400_000,
      sizeBytes: 5_710_000,
      status: "inactive",
      archived: true,
      groups: demoGroups("/private/tmp/deleted-worktree", "product", "/Users/me/code/product"),
      metadata: { source: "vscode", adapter: "demo" },
    },
    {
      provider: "codex",
      id: "019c1ca4-1a32-7550-a8b9-a067cb668601",
      title: "Trace intermittent WebSocket disconnects",
      directory: "/Users/me/code/gateway",
      directoryExists: true,
      createdAt: now - 2 * 86_400_000,
      updatedAt: now - 6 * 3_600_000,
      sizeBytes: 3_240_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/code/gateway", "gateway", "/Users/me/code/gateway"),
      metadata: { source: "cli", adapter: "demo" },
    },
    {
      provider: "codex",
      id: "019be126-94de-7443-a3fa-dbb7bd168602",
      title: "Remove the legacy billing worktree",
      directory: "/Users/me/.worktrees/billing-cleanup",
      directoryExists: false,
      createdAt: now - 24 * 86_400_000,
      updatedAt: now - 18 * 86_400_000,
      sizeBytes: 4_420_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/.worktrees/billing-cleanup", "billing", "/Users/me/code/billing"),
      metadata: { source: "cli", adapter: "demo" },
    },
    {
      provider: "codex",
      id: "019c054c-1db9-766a-867f-7cccd7168603",
      title: "Document the deployment rollback procedure",
      directory: "/Users/me/code/operations",
      directoryExists: true,
      createdAt: now - 7 * 86_400_000,
      updatedAt: now - 3 * 86_400_000,
      sizeBytes: 1_180_000,
      status: "inactive",
      archived: true,
      groups: demoGroups("/Users/me/code/operations", "operations", "/Users/me/code/operations"),
      metadata: { source: "vscode", adapter: "demo" },
    },
    {
      provider: "claude",
      id: "2319408a-5ef5-40de-a3e1-2a93e5f5a611",
      title: "Migrate dashboard charts to the new API",
      directory: "/Users/me/code/dashboard",
      directoryExists: true,
      createdAt: now - 13 * 86_400_000,
      updatedAt: now - 9 * 86_400_000,
      sizeBytes: 6_840_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/code/dashboard", "dashboard", "/Users/me/code/dashboard"),
      metadata: { projectKey: "dashboard", adapter: "demo" },
    },
    {
      provider: "claude",
      id: "5481a13c-951c-459b-95d4-ae8fc452a612",
      title: "Review the removed payments worktree",
      directory: "/Users/me/.worktrees/payments-review",
      directoryExists: false,
      createdAt: now - 19 * 86_400_000,
      updatedAt: now - 14 * 86_400_000,
      sizeBytes: 9_460_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/.worktrees/payments-review", "payments", "/Users/me/code/payments"),
      metadata: { projectKey: "payments-review", adapter: "demo" },
    },
    {
      provider: "claude",
      id: "a67def44-411d-41a2-bc12-b5a9c7b2a613",
      title: "Explain the cache invalidation strategy",
      directory: "/Users/me/code/platform",
      directoryExists: true,
      createdAt: now - 30 * 86_400_000,
      updatedAt: now - 21 * 86_400_000,
      sizeBytes: 2_160_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/code/platform", "platform", "/Users/me/code/platform"),
      metadata: { projectKey: "platform", adapter: "demo" },
    },
    {
      provider: "claude",
      id: "db015796-7c60-48a7-a784-e928ec42a614",
      title: "Prototype search ranking experiments",
      directory: "/private/tmp/search-ranking-worktree",
      directoryExists: false,
      createdAt: now - 45 * 86_400_000,
      updatedAt: now - 36 * 86_400_000,
      sizeBytes: 12_080_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/private/tmp/search-ranking-worktree", "search", "/Users/me/code/search"),
      metadata: { projectKey: "search-ranking", adapter: "demo" },
    },
    {
      provider: "opencode",
      id: "ses_81a62d4e71afB8tK2pYxL9cQa1",
      title: "Add structured logging to background jobs",
      directory: "/Users/me/code/workers",
      directoryExists: true,
      createdAt: now - 3 * 86_400_000,
      updatedAt: now - 4 * 3_600_000,
      sizeBytes: 1_740_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/code/workers", "workers", "/Users/me/code/workers"),
      metadata: { projectId: "prj_workers", adapter: "demo" },
    },
    {
      provider: "opencode",
      id: "ses_a6832ca187d1H7nQ4zTrV3mLb2",
      title: "Investigate the deleted docs preview",
      directory: "/Users/me/.worktrees/docs-preview",
      directoryExists: false,
      createdAt: now - 11 * 86_400_000,
      updatedAt: now - 6 * 86_400_000,
      sizeBytes: 2_680_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/Users/me/.worktrees/docs-preview", "docs", "/Users/me/code/docs"),
      metadata: { projectId: "prj_docs_preview", adapter: "demo" },
    },
    {
      provider: "opencode",
      id: "ses_b9187ad59a02C5vM6kWsN4pEc3",
      title: "Prepare the v2 release notes",
      directory: "/Users/me/code/product",
      directoryExists: true,
      createdAt: now - 16 * 86_400_000,
      updatedAt: now - 10 * 86_400_000,
      sizeBytes: 940_000,
      status: "inactive",
      archived: true,
      groups: demoGroups("/Users/me/code/product", "product", "/Users/me/code/product"),
      metadata: { projectId: "prj_product", adapter: "demo" },
    },
    {
      provider: "opencode",
      id: "ses_f3501cc791e2D4xN8qZuP6rJd4",
      title: "Clean up the abandoned API worktree",
      directory: "/private/tmp/api-v2-worktree",
      directoryExists: false,
      createdAt: now - 28 * 86_400_000,
      updatedAt: now - 20 * 86_400_000,
      sizeBytes: 3_360_000,
      status: "inactive",
      archived: false,
      groups: demoGroups("/private/tmp/api-v2-worktree", "api", "/Users/me/code/api"),
      metadata: { projectId: "prj_api_v2", adapter: "demo" },
    },
  ]
  return sessions
}

function demoGroups(folder: string, project: string, repo: string): AgentSession["groups"] {
  return {
    folder: { id: folder, label: folder.split("/").at(-1) || folder, path: folder },
    project: { id: project, label: project, path: folder },
    repo: { id: repo, label: repo.split("/").at(-1) || repo, path: repo },
  }
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}
