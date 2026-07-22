export interface CommandResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface CommandRunner {
  run(command: string[], options?: { cwd?: string; timeoutMs?: number }): Promise<CommandResult>
}

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

export class NodeCommandRunner implements CommandRunner {
  async run(command: string[], options: { cwd?: string; timeoutMs?: number } = {}): Promise<CommandResult> {
    const executable = command[0]
    if (!executable) throw new Error("Cannot run an empty command")

    return new Promise((resolve, reject) => {
      const child = spawn(executable, command.slice(1), {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      })
      const stdout: Buffer[] = []
      const stderr: Buffer[] = []
      let stdoutBytes = 0
      let stderrBytes = 0
      let settled = false

      const finish = (callback: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        callback()
      }
      const collect = (target: Buffer[], chunk: Buffer, stream: "stdout" | "stderr") => {
        if (stream === "stdout") stdoutBytes += chunk.byteLength
        else stderrBytes += chunk.byteLength
        if (stdoutBytes > MAX_OUTPUT_BYTES || stderrBytes > MAX_OUTPUT_BYTES) {
          child.kill()
          finish(() => reject(new Error(`Command output exceeded ${MAX_OUTPUT_BYTES} bytes: ${executable}`)))
          return
        }
        target.push(chunk)
      }

      child.stdout.on("data", (chunk: Buffer) => collect(stdout, chunk, "stdout"))
      child.stderr.on("data", (chunk: Buffer) => collect(stderr, chunk, "stderr"))
      child.on("error", (error) => finish(() => reject(error)))
      child.on("close", (code) => finish(() => resolve({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode: code ?? 1,
      })))

      const timeout = setTimeout(() => {
        child.kill()
        finish(() => reject(new Error(`Command timed out after ${options.timeoutMs ?? 10_000} ms: ${executable}`)))
      }, options.timeoutMs ?? 10_000)
    })
  }
}

export function commandError(command: string[], result: CommandResult): Error {
  const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`
  return new Error(`${command.join(" ")}: ${detail}`)
}
import { spawn } from "node:child_process"
