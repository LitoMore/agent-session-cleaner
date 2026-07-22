import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

interface RpcResponse {
  id?: number
  result?: unknown
  error?: { code?: number; message?: string }
}

export class CodexRpcClient {
  private child: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, PendingRequest>()
  private stdoutBuffer = ""
  private stderrBuffer = ""
  private spawnError?: Error

  constructor() {
    this.child = spawn("codex", ["app-server", "--stdio"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    })

    this.child.stdout.setEncoding("utf8")
    this.child.stderr.setEncoding("utf8")
    this.child.stdout.on("data", (chunk: string) => this.consume(chunk))
    this.child.stderr.on("data", (chunk: string) => {
      if (this.stderrBuffer.length < 64 * 1024) this.stderrBuffer += chunk
    })
    this.child.on("error", (error) => {
      this.spawnError = error
      this.rejectAll(error)
    })
    this.child.on("exit", (code) => {
      if (this.pending.size === 0) return
      this.rejectAll(new Error(this.stderrBuffer.trim() || `codex app-server exited with code ${code}`))
    })
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      clientInfo: {
        name: "agent_session_cleaner",
        title: "Agent Session Cleaner",
        version: "0.1.0",
      },
      capabilities: {},
    })
    this.notify("initialized")
  }

  request(method: string, params?: unknown, timeoutMs = 8_000): Promise<unknown> {
    if (this.spawnError) return Promise.reject(this.spawnError)
    const id = this.nextId++
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`codex app-server timed out while calling ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.child.stdin.write(`${payload}\n`)
    })
  }

  notify(method: string, params?: unknown): void {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) })
    this.child.stdin.write(`${payload}\n`)
  }

  close(): void {
    this.rejectAll(new Error("codex app-server client closed"))
    this.child.kill()
  }

  private consume(chunk: string): void {
    this.stdoutBuffer += chunk
    while (true) {
      const newline = this.stdoutBuffer.indexOf("\n")
      if (newline < 0) return
      const line = this.stdoutBuffer.slice(0, newline).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
      if (!line) continue

      let message: RpcResponse
      try {
        message = JSON.parse(line) as RpcResponse
      } catch {
        continue
      }
      if (typeof message.id !== "number") continue
      const pending = this.pending.get(message.id)
      if (!pending) continue
      clearTimeout(pending.timer)
      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(new Error(message.error.message || `JSON-RPC error ${message.error.code ?? "unknown"}`))
      } else {
        pending.resolve(message.result)
      }
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }
}
