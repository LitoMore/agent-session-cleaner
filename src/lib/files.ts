import { open, readdir, stat } from "node:fs/promises"
import path from "node:path"

export async function pathExists(target: string | undefined): Promise<boolean | null> {
  if (!target) return null
  try {
    await stat(target)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    return null
  }
}

export async function fileSize(target: string | undefined): Promise<number | undefined> {
  if (!target) return undefined
  try {
    const info = await stat(target)
    return info.isFile() ? info.size : undefined
  } catch {
    return undefined
  }
}

export async function readHead(filePath: string, maxBytes = 256 * 1024): Promise<string> {
  const handle = await open(filePath, "r")
  try {
    const info = await handle.stat()
    const length = Math.min(info.size, maxBytes)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    return buffer.toString("utf8")
  } finally {
    await handle.close()
  }
}

export async function walkFiles(root: string, accept: (filePath: string) => boolean): Promise<string[]> {
  const files: string[] = []

  async function visit(directory: string): Promise<void> {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }

    await Promise.all(
      entries.map(async (entry) => {
        const entryPath = path.join(directory, entry.name)
        if (entry.isDirectory()) await visit(entryPath)
        else if (entry.isFile() && accept(entryPath)) files.push(entryPath)
      }),
    )
  }

  await visit(root)
  return files
}

export function jsonLines(input: string): unknown[] {
  const values: unknown[] = []
  for (const line of input.split("\n")) {
    if (!line.trim()) continue
    try {
      values.push(JSON.parse(line))
    } catch {
      // A truncated final line is normal while an agent is writing a transcript.
    }
  }
  return values
}

export function findStringByKeys(value: unknown, keys: ReadonlySet<string>, depth = 0): string | undefined {
  if (!value || typeof value !== "object" || depth > 5) return undefined
  for (const [key, child] of Object.entries(value)) {
    if (keys.has(key) && typeof child === "string" && child.length > 0) return child
  }
  for (const child of Object.values(value)) {
    const found = findStringByKeys(child, keys, depth + 1)
    if (found) return found
  }
  return undefined
}

export function firstUserText(values: unknown[]): string | undefined {
  for (const value of values) {
    if (!value || typeof value !== "object") continue
    const record = value as Record<string, unknown>
    const message = record.message
    const role =
      record.role ??
      (message && typeof message === "object" ? (message as Record<string, unknown>).role : undefined)
    const type = record.type
    if (role !== "user" && type !== "user" && type !== "user_message") continue
    const content =
      record.content ??
      (message && typeof message === "object" ? (message as Record<string, unknown>).content : undefined)
    const text = textFromContent(content)
    if (text) return compactTitle(text)
  }
  return undefined
}

function textFromContent(content: unknown): string | undefined {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return undefined
  for (const part of content) {
    if (typeof part === "string") return part
    if (part && typeof part === "object") {
      const text = (part as Record<string, unknown>).text
      if (typeof text === "string") return text
    }
  }
  return undefined
}

export function compactTitle(input: string, maxLength = 80): string {
  const singleLine = input.replace(/\s+/g, " ").trim()
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength - 1)}…` : singleLine
}
