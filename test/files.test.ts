import { describe, expect, test } from "vitest"
import { compactTitle, findStringByKeys, firstUserText, jsonLines } from "../src/lib/files"

describe("JSONL helpers", () => {
  test("ignores malformed and truncated lines", () => {
    expect(jsonLines('{"ok":1}\nnot-json\n{"partial"')).toEqual([{ ok: 1 }])
  })

  test("extracts Claude-style user content", () => {
    const values = [
      { type: "system", cwd: "/tmp/worktree" },
      { type: "user", message: { role: "user", content: [{ type: "text", text: "Fix the tests\nplease" }] } },
    ]
    expect(firstUserText(values)).toBe("Fix the tests please")
    expect(findStringByKeys(values, new Set(["cwd"]))).toBe("/tmp/worktree")
  })

  test("truncates titles", () => {
    expect(compactTitle("a".repeat(100), 10)).toBe("aaaaaaaaa…")
  })
})
