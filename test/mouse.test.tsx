import { afterEach, describe, expect, test } from "vitest"
import { testRender } from "@opentui/react/test-utils"
import type { TestRendererSetup } from "@opentui/core/testing"
import { act } from "react"
import { App } from "../src/app"
import { createProviders } from "../src/providers"
import type { AgentSession } from "../src/domain"

describe("mouse navigation", () => {
  let screen: TestRendererSetup | undefined

  afterEach(() => {
    act(() => screen?.renderer.destroy())
    screen = undefined
  })

  test("hover selects and single-click opens a provider", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("[ Refresh ]")

    // Providers are ordered by updated time; Claude Code is the third row.
    await act(async () => screen!.mockMouse.moveTo(8, 6))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("[ Refresh ]")
    expect(screen.captureCharFrame()).toContain("Provider        Claude Code")

    await act(async () => screen!.mockMouse.click(8, 6))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Providers / Claude Code")
    expect(screen.captureCharFrame()).toContain("Project groups")
    expect(screen.captureCharFrame()).toContain("Group(g) Project Repository Folder")
    expect(screen.captureCharFrame()).toContain("Archived · Group(g) Project Repository Folder · Order(o) Updated")

    act(() => screen!.mockInput.pressArrow("up"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("[ Refresh ]")
    expect(screen.captureCharFrame()).toContain("Group(g) Project Repository Folder")

    act(() => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("[ Refresh ]")
    await act(async () => screen!.mockMouse.moveTo(8, 5))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Providers / Claude Code / checkout")
    expect(screen.captureCharFrame()).not.toContain("Providers / Claude Code / Project / checkout")
    expect(screen.captureCharFrame()).toContain("[ Refresh ]")
  })

  test("wheel changes the selected provider", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockMouse.scroll(8, 5, "down"))
    await act(async () => screen!.flush())
    const frame = screen.captureCharFrame()
    expect(frame).toContain("Provider        OpenCode")
  })

  test("opens Help with ? and cycles Show and Group by", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockInput.pressKey("?"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("┌─ Help")
    expect(screen.captureCharFrame()).toContain("s               Cycle Show")
    expect(screen.captureCharFrame()).not.toContain("[ Close ]")

    await act(async () => screen!.mockInput.pressKey("?"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("┌─ Help")

    await act(async () => screen!.mockInput.pressKey("s"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Providers · 7 sessions · 7 orphaned")

    await act(async () => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Project groups")
    await act(async () => screen!.mockInput.pressKey("g"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Repository groups")
  })

  test("cycles Order and sorts providers by known size", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Order(o) Updated Size Name")
    expect(screen.captureCharFrame()).toContain("Provider        Codex")

    await act(async () => screen!.mockInput.pressKey("o"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Provider        Claude Code")
  })

  test("reviews all orphaned sessions directly from the provider view", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Show(s) All Orphaned Archived")
    expect(screen.captureCharFrame()).toContain("Providers · 15 sessions · 7 orphaned")

    await act(async () => screen!.mockInput.pressKey("DELETE"))
    await act(async () => screen!.flush())
    const preview = screen.captureCharFrame()
    expect(preview).toContain("All orphaned sessions (7)")
    expect(preview).toContain("$ codex delete --force")
    expect(preview).toContain("Skipped providers: Claude Code")

    await act(async () => screen!.mockInput.pressKey("y"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("Delete preview")
    expect(screen.captureCharFrame()).toContain("Demo mode never executes orphan cleanup commands.")
  })

  test("uses Delete for group orphan cleanup and Shift-Delete for the entire group", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    const groupFrame = screen.captureCharFrame()
    expect(groupFrame).toContain("Del: orphaned")
    expect(groupFrame).toContain("Shift+Del: entire group")

    await act(async () => screen!.mockInput.pressKey("DELETE"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("product orphaned sessions (1)")

    await act(async () => screen!.mockInput.pressKey("n"))
    await act(async () => screen!.flush())
    await act(async () => screen!.mockInput.pressKey("DELETE", { shift: true }))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("product (2 sessions)")
    expect(screen.captureCharFrame()).toContain("Permanently deletes 2 Codex sessions")
  })

  test("accepts Shift-Backspace as group deletion when the terminal reports its modifier", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30, kittyKeyboard: true },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    await act(async () => screen!.mockInput.pressBackspace({ shift: true }))
    await act(async () => screen!.flush())

    expect(screen.captureCharFrame()).toContain("product (2 sessions)")
    expect(screen.captureCharFrame()).toContain("Permanently deletes 2 Codex sessions")
  })

  test("opens a single-session delete preview from inside a group", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockMouse.click(8, 4))
    await act(async () => screen!.flush())
    await act(async () => screen!.mockMouse.click(8, 4))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("[ Delete session… ]")

    await act(async () => screen!.mockInput.pressKey("DELETE"))
    await act(async () => screen!.flush())
    const frame = screen.captureCharFrame()
    expect(frame).toContain("Delete preview")
    expect(frame).toContain("$ codex delete --f")
    expect(frame).toContain("Demo mode")

    await act(async () => screen!.mockInput.pressKey("n"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).not.toContain("Delete preview")
    await act(async () => screen!.mockInput.pressKey("BACKSPACE"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("Delete preview")
  })

  test("shows Claude's blocked reason and dry-run alternative without repeating it in the footer", async () => {
    screen = await testRender(
      <App providers={createProviders()} demo />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())

    await act(async () => screen!.mockInput.pressArrow("down"))
    await act(async () => screen!.mockInput.pressArrow("down"))
    await act(async () => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    await act(async () => screen!.mockInput.pressArrow("right"))
    await act(async () => screen!.flush())
    await act(async () => screen!.mockInput.pressKey("DELETE"))
    await act(async () => screen!.flush())

    const frame = screen.captureCharFrame()
    expect(frame).toContain("Reason")
    expect(frame).toContain("Claude Code does not support deleting an individual session.")
    expect(frame).toContain("Safe alternative")
    expect(frame).toContain("--dry-run")
    expect(frame).toContain("Blocked · Press n/Esc to close.")
    expect(frame).not.toContain("Blocked: Claude Code")
  })

  test("hovering a visible row after scrolling does not recenter the viewport", async () => {
    const sessions: AgentSession[] = Array.from({ length: 25 }, (_, index) => ({
      provider: "codex",
      id: `session-${index}`,
      title: `Session ${index}`,
      directoryExists: null,
      updatedAt: index,
      status: "inactive",
      archived: false,
      groups: { project: { id: `project-${index}`, label: `project-${index}` } },
      metadata: { projectId: `project-${index}` },
    }))
    screen = await testRender(
      <App providers={createProviders()} demo initialSessions={sessions} />,
      { width: 120, height: 30 },
    )
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("25 sessions")

    await act(async () => screen!.mockMouse.click(8, 4))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("project-24")
    expect(screen.captureCharFrame()).toContain("project-2")
    expect(screen.captureCharFrame()).not.toContain("│ project-1 ")

    await act(async () => screen!.mockMouse.scroll(8, 8, "down"))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("project-23")
    expect(screen.captureCharFrame()).not.toContain("project-24")

    await act(async () => screen!.mockMouse.moveTo(8, 20))
    await act(async () => screen!.flush())
    expect(screen.captureCharFrame()).toContain("project-23")
    expect(screen.captureCharFrame()).not.toContain("project-24")
  })
})
