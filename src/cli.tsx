import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { App } from "./app.js"
import { createProviders } from "./providers/index.js"

const args = new Set(process.argv.slice(2))

if (args.has("--help") || args.has("-h")) {
  console.log(`agent-session-cleaner

Inspect local Codex, Claude Code, and OpenCode sessions in an OpenTUI dashboard.

Usage:
  agent-session-cleaner [options]
  asc [options]

Options:
  --demo          Use safe built-in sample data
  -h, --help      Show this help

Every supported deletion requires an explicit in-app preview and confirmation. Claude Code single-session deletion is not supported.`)
  process.exit(0)
}

const renderer = await createCliRenderer({ exitOnCtrlC: false })
createRoot(renderer).render(
  <App
    providers={createProviders()}
    demo={args.has("--demo")}
  />,
)
