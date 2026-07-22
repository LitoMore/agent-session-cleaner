import { describe, expect, test } from "vitest"
import { OpenCodeProvider, parseOpenCodeJson, parseOpenCodeSizes } from "../src/providers/opencode"
import type { CommandRunner } from "../src/lib/process"

describe("OpenCode CLI parser", () => {
  test("parses JSON with surrounding log output and ANSI", () => {
    const output = '\u001b[32minfo\u001b[0m\n[{"id":"ses_1","title":"Hello","directory":"/tmp/missing"}]\n'
    expect(parseOpenCodeJson(output)).toEqual([
      { id: "ses_1", title: "Hello", directory: "/tmp/missing" },
    ])
  })

  test("rejects non-array output", () => {
    expect(() => parseOpenCodeJson('{"id":"ses_1"}')).toThrow()
  })

  test("parses per-session sizes from the official database TSV output", () => {
    expect(parseOpenCodeSizes("session_id\tsize_bytes\nses_1\t2048\nses_2\t0\n")).toEqual(new Map([
      ["ses_1", 2048],
      ["ses_2", 0],
    ]))
  })

  test("adds database payload sizes to listed sessions", async () => {
    const commands: string[][] = []
    const runner: CommandRunner = {
      async run(command) {
        commands.push(command)
        if (command[1] === "session") {
          return {
            stdout: '[{"id":"ses_1","title":"Hello"}]',
            stderr: "",
            exitCode: 0,
          }
        }
        return {
          stdout: "session_id\tsize_bytes\nses_1\t4096\n",
          stderr: "",
          exitCode: 0,
        }
      },
    }

    const sessions = await new OpenCodeProvider(runner).list()

    expect(sessions[0]?.sizeBytes).toBe(4096)
    expect(commands[1]?.slice(0, 2)).toEqual(["opencode", "db"])
  })

  test("keeps listing sessions when the size query is unavailable", async () => {
    const runner: CommandRunner = {
      async run(command) {
        return command[1] === "session"
          ? { stdout: '[{"id":"ses_1"}]', stderr: "", exitCode: 0 }
          : { stdout: "", stderr: "unsupported", exitCode: 1 }
      },
    }

    const sessions = await new OpenCodeProvider(runner).list()

    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.sizeBytes).toBeUndefined()
  })
})
