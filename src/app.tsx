import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createTextAttributes } from "@opentui/core"
import type { MouseEvent as TuiMouseEvent } from "@opentui/core"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import type {
  AgentSession,
  BulkDeletePlan,
  DeletePlan,
  GroupMode,
  LoadResult,
  ProviderId,
  SessionProvider,
} from "./domain.js"
import { executeBulkDelete, executeDelete } from "./deletion.js"
import { equivalentGroupings, groupSessions, providerSummary, type SessionGroup } from "./grouping.js"
import { executeOrphanCleanup, planOrphanCleanup, type OrphanCleanupPlan } from "./orphan-cleanup.js"
import { demoSessions, loadAll } from "./providers/index.js"

interface AppProps {
  providers: SessionProvider[]
  demo: boolean
  initialSessions?: AgentSession[]
}

type View = "providers" | "groups" | "sessions"
type SessionFilter = "all" | "orphaned" | "archived"
type OrderMode = "updated" | "size" | "name"
type DeleteTarget =
  | { type: "session"; session: AgentSession; provider: SessionProvider; plan: DeletePlan }
  | { type: "group"; group: SessionGroup; provider: SessionProvider; plan: BulkDeletePlan }
  | { type: "orphaned"; label: string; returnView: "providers" | "groups"; plan: OrphanCleanupPlan }

const PROVIDER_IDS: ProviderId[] = ["codex", "claude", "opencode"]
const GROUP_MODES: GroupMode[] = ["project", "repo", "folder"]
const BOLD = createTextAttributes({ bold: true })
const DIM = createTextAttributes({ dim: true })
const ACTIVE_TAB = createTextAttributes({ bold: true, underline: true })

export function App({ providers, demo, initialSessions }: AppProps) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const [result, setResult] = useState<LoadResult>({ sessions: initialSessions ?? (demo ? demoSessions() : []), errors: {} })
  const [loading, setLoading] = useState(!demo && !initialSessions)
  const [view, setView] = useState<View>("providers")
  const [providerId, setProviderId] = useState<ProviderId>()
  const [groupMode, setGroupMode] = useState<GroupMode>("project")
  const [groupKey, setGroupKey] = useState<string>()
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [scrollOffset, setScrollOffset] = useState(0)
  const [filterMode, setFilterMode] = useState<SessionFilter>("all")
  const [orderMode, setOrderMode] = useState<OrderMode>("updated")
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>()
  const [helpOpen, setHelpOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [mouseActive, setMouseActive] = useState(false)
  const lastPointerPosition = useRef<{ x: number; y: number } | undefined>(undefined)
  const [notice, setNotice] = useState(demo ? "Demo data · delete execution disabled" : "Read-only mode")

  const refresh = useCallback(async () => {
    if (demo) {
      setResult({ sessions: initialSessions ?? demoSessions(), errors: {} })
      setNotice("Demo data refreshed")
      return
    }
    setLoading(true)
    setNotice("Loading local sessions…")
    const next = await loadAll(providers)
    setResult(next)
    setLoading(false)
    const failures = Object.keys(next.errors).length
    setNotice(failures > 0 ? `Loaded with ${failures} provider error${failures === 1 ? "" : "s"}` : "Sessions refreshed")
  }, [demo, initialSessions, providers])

  useEffect(() => {
    if (!demo && !initialSessions) void refresh()
  }, [demo, initialSessions, refresh])

  const provider = providerId ? providers.find((item) => item.id === providerId) : undefined
  const filteredSessions = useMemo(
    () => result.sessions.filter((session) => matchesFilter(session, filterMode)),
    [filterMode, result.sessions],
  )
  const allProviderSessions = useMemo(
    () => providerId ? result.sessions.filter((session) => session.provider === providerId) : [],
    [providerId, result.sessions],
  )
  const providerSessions = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return allProviderSessions.filter((session) => {
      if (!matchesFilter(session, filterMode)) return false
      if (!normalizedQuery) return true
      return [session.title, session.id, session.directory, session.groups?.project?.label, session.groups?.repo?.label]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(normalizedQuery))
    })
  }, [allProviderSessions, filterMode, query])
  const availableGroupModes = useMemo(
    () => GROUP_MODES.filter((mode) => mode !== "project" || !equivalentGroupings(allProviderSessions, "project", "folder")),
    [allProviderSessions],
  )
  const providerIds = useMemo(
    () => [...PROVIDER_IDS].sort((left, right) => compareProviders(left, right, filteredSessions, orderMode)),
    [filteredSessions, orderMode],
  )
  const groups = useMemo(
    () => groupSessions(providerSessions, groupMode).sort((left, right) => compareGroups(left, right, orderMode)),
    [groupMode, orderMode, providerSessions],
  )
  const activeGroup = groups.find((group) => group.key === groupKey)
  const activeSessions = useMemo(
    () => [...(activeGroup?.sessions ?? [])].sort((left, right) => compareSessions(left, right, orderMode)),
    [activeGroup, orderMode],
  )
  const contextSessions = view === "providers" ? filteredSessions : providerSessions

  const itemCount = view === "providers" ? providerIds.length : view === "groups" ? groups.length : activeSessions.length
  useEffect(() => {
    setSelectedIndex((current) => Math.max(0, Math.min(current, itemCount - 1)))
  }, [itemCount])

  const selectedProviderId = view === "providers" ? providerIds[selectedIndex] : providerId
  const selectedGroup = view === "groups" ? groups[selectedIndex] : activeGroup
  const selectedSession = view === "sessions" ? activeSessions[selectedIndex] : undefined

  const horizontal = dimensions.width >= 105
  const listHeight = horizontal ? dimensions.height - 4 : Math.max(8, Math.floor((dimensions.height - 6) * 0.56))
  const rowCapacity = Math.max(1, listHeight - 3)
  const maxWindowStart = Math.max(0, itemCount - rowCapacity)
  const windowStart = Math.max(0, Math.min(scrollOffset, maxWindowStart))

  useEffect(() => {
    setScrollOffset((current) => {
      const clamped = Math.max(0, Math.min(current, maxWindowStart))
      if (selectedIndex < clamped) return selectedIndex
      if (selectedIndex >= clamped + rowCapacity) {
        return Math.min(maxWindowStart, selectedIndex - rowCapacity + 1)
      }
      return clamped
    })
  }, [groupKey, groupMode, maxWindowStart, providerId, rowCapacity, selectedIndex, view])

  const goForward = useCallback((targetIndex = selectedIndex) => {
    if (view === "providers") {
      const nextProvider = providerIds[targetIndex]
      if (!nextProvider) return
      setProviderId(nextProvider)
      setView("groups")
      setSelectedIndex(0)
    } else if (view === "groups") {
      const nextGroup = groups[targetIndex]
      if (!nextGroup) return
      setGroupKey(nextGroup.key)
      setView("sessions")
      setSelectedIndex(0)
    }
  }, [groups, providerIds, selectedIndex, view])

  const selectWithMouse = useCallback((index: number, event: TuiMouseEvent) => {
    if (event.button !== 0) return
    lastPointerPosition.current = { x: event.x, y: event.y }
    setMouseActive(true)
    event.stopPropagation()
    setSelectedIndex(index)
    goForward(index)
  }, [goForward])

  const activateFromMouseMovement = useCallback((event: TuiMouseEvent): boolean => {
    const previous = lastPointerPosition.current
    lastPointerPosition.current = { x: event.x, y: event.y }
    if (previous && previous.x === event.x && previous.y === event.y) return false
    setMouseActive(true)
    return true
  }, [])

  const scrollWithMouse = useCallback((event: TuiMouseEvent) => {
    lastPointerPosition.current = { x: event.x, y: event.y }
    setMouseActive(true)
    const direction = event.scroll?.direction
    if (direction !== "up" && direction !== "down") return
    event.preventDefault()
    event.stopPropagation()
    const amount = Math.max(1, Math.min(5, Math.round(Math.abs(event.scroll?.delta ?? 1))))
    if (maxWindowStart === 0) {
      setSelectedIndex((current) => direction === "up"
        ? Math.max(0, current - amount)
        : Math.min(Math.max(0, itemCount - 1), current + amount))
      return
    }
    const nextStart = Math.max(0, Math.min(maxWindowStart, windowStart + (direction === "up" ? -amount : amount)))
    setScrollOffset(nextStart)
    setSelectedIndex((current) => Math.max(nextStart, Math.min(current, Math.min(itemCount - 1, nextStart + rowCapacity - 1))))
  }, [itemCount, maxWindowStart, rowCapacity, windowStart])

  const goBack = useCallback(() => {
    if (view === "sessions") {
      const index = groups.findIndex((group) => group.key === groupKey)
      setView("groups")
      setSelectedIndex(Math.max(0, index))
      setGroupKey(undefined)
    } else if (view === "groups") {
      setView("providers")
      setSelectedIndex(Math.max(0, providerIds.indexOf(providerId!)))
      setProviderId(undefined)
      setQuery("")
    }
  }, [groupKey, groups, providerId, providerIds, view])

  const cycleGroupMode = useCallback((direction = 1) => {
    setGroupMode((current) => {
      const index = Math.max(0, availableGroupModes.indexOf(current))
      return availableGroupModes[(index + direction + availableGroupModes.length) % availableGroupModes.length] ?? "folder"
    })
    setGroupKey(undefined)
    setView((current) => (current === "providers" ? current : "groups"))
    setSelectedIndex(0)
  }, [availableGroupModes])

  useEffect(() => {
    if (view === "providers" || availableGroupModes.includes(groupMode)) return
    setGroupMode(availableGroupModes[0] ?? "folder")
    setGroupKey(undefined)
    setView("groups")
    setSelectedIndex(0)
  }, [availableGroupModes, groupMode, view])

  const selectGroupMode = useCallback((mode: GroupMode) => {
    if (!availableGroupModes.includes(mode)) {
      setNotice("Project grouping is hidden because it is identical to Folder for this provider.")
      return
    }
    setGroupMode(mode)
    setGroupKey(undefined)
    setView("groups")
    setSelectedIndex(0)
  }, [availableGroupModes])

  const selectFilter = useCallback((mode: SessionFilter) => {
    setFilterMode(mode)
    setSelectedIndex(0)
    setScrollOffset(0)
    setGroupKey(undefined)
    if (view === "sessions") setView("groups")
  }, [view])

  const cycleFilter = useCallback(() => {
    const modes: SessionFilter[] = ["all", "orphaned", "archived"]
    const index = modes.indexOf(filterMode)
    selectFilter(modes[(index + 1) % modes.length] ?? "all")
  }, [filterMode, selectFilter])

  const selectOrder = useCallback((mode: OrderMode) => {
    setOrderMode(mode)
    setSelectedIndex(0)
    setScrollOffset(0)
  }, [])

  const cycleOrder = useCallback(() => {
    const modes: OrderMode[] = ["updated", "size", "name"]
    const index = modes.indexOf(orderMode)
    selectOrder(modes[(index + 1) % modes.length] ?? "updated")
  }, [orderMode, selectOrder])

  const openDeletePreview = useCallback((action: "default" | "group" = "default") => {
    if (view === "providers") {
      const plan = planOrphanCleanup(result.sessions, providers)
      if (plan.candidateCount === 0) {
        setNotice(plan.description)
        return
      }
      setDeleteTarget({ type: "orphaned", label: "All orphaned sessions", returnView: "providers", plan })
      return
    }
    if (!provider) return
    if (view === "sessions" && selectedSession) {
      setDeleteTarget({ type: "session", session: selectedSession, provider, plan: provider.planDelete(selectedSession) })
    } else if (view === "groups" && selectedGroup) {
      if (action !== "group") {
        const plan = planOrphanCleanup(selectedGroup.sessions, providers)
        if (plan.candidateCount === 0) {
          setNotice("This group has no orphaned sessions.")
          return
        }
        setDeleteTarget({
          type: "orphaned",
          label: `${selectedGroup.ref.label} orphaned sessions`,
          returnView: "groups",
          plan,
        })
        return
      }
      const plan = provider.planBulkDelete?.(selectedGroup.sessions, groupMode)
      if (!plan) {
        setNotice(`${provider.label} does not support group deletion.`)
        return
      }
      setDeleteTarget({ type: "group", group: selectedGroup, provider, plan })
    }
  }, [groupMode, provider, providers, result.sessions, selectedGroup, selectedSession, view])

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || busy) return
    setBusy(true)
    try {
      const outcome = deleteTarget.type === "session"
        ? await executeDelete({ demo, provider: deleteTarget.provider, session: deleteTarget.session })
        : deleteTarget.type === "group"
          ? await executeBulkDelete({
              demo,
              provider: deleteTarget.provider,
              sessions: deleteTarget.group.sessions,
              mode: deleteTarget.group.mode,
            })
          : await executeOrphanCleanup({ demo, plan: deleteTarget.plan })
      setNotice(outcome.message)
      if (outcome.status === "deleted") {
        setView(deleteTarget.type === "orphaned"
          ? deleteTarget.returnView
          : deleteTarget.type === "group"
            ? "groups"
            : "sessions")
        await refresh()
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
      setDeleteTarget(undefined)
    }
  }, [busy, deleteTarget, demo, refresh])

  useKeyboard((key) => {
    setMouseActive(false)
    if (busy) return
    const helpKey = key.sequence === "?" || key.name === "question" || (key.shift && key.name === "slash")
    if (helpOpen) {
      if (key.name === "q" || (key.ctrl && key.name === "c")) renderer.destroy()
      else if (key.name === "escape" || helpKey || (key.ctrl && key.name === "g")) setHelpOpen(false)
      return
    }
    if (deleteTarget) {
      if (key.name === "escape" || key.name === "n" || (key.ctrl && key.name === "g")) setDeleteTarget(undefined)
      else if (key.name === "y") void confirmDelete()
      return
    }
    if (searching) {
      if (key.name === "escape" || key.name === "return" || (key.ctrl && key.name === "g")) setSearching(false)
      else if (key.name === "backspace") setQuery((value) => value.slice(0, -1))
      else if (!key.ctrl && !key.meta && key.sequence.length === 1 && key.sequence >= " ") setQuery((value) => value + key.sequence)
      return
    }

    const next = key.name === "j" || key.name === "down" || (key.ctrl && key.name === "n")
    const previous = key.name === "k" || key.name === "up" || (key.ctrl && key.name === "p")
    const forward = key.name === "return" || key.name === "l" || key.name === "right" || (key.ctrl && key.name === "f")
    const back = key.name === "escape" || key.name === "h" || key.name === "left" || (key.ctrl && key.name === "b")
    const deleteKey = key.name === "delete" || key.name === "backspace"
    const groupDeleteKey = key.shift && deleteKey

    if (key.name === "q" || (key.ctrl && key.name === "c")) renderer.destroy()
    else if (next) setSelectedIndex((value) => Math.min(value + 1, itemCount - 1))
    else if (previous) setSelectedIndex((value) => Math.max(0, value - 1))
    else if (key.ctrl && key.name === "a") setSelectedIndex(0)
    else if (key.ctrl && key.name === "e") setSelectedIndex(Math.max(0, itemCount - 1))
    else if (key.ctrl && key.name === "v") setSelectedIndex((value) => Math.min(value + rowCapacity, itemCount - 1))
    else if ((key.meta || key.option) && key.name === "v") setSelectedIndex((value) => Math.max(0, value - rowCapacity))
    else if (key.ctrl && key.name === "g") goBack()
    else if (forward) goForward()
    else if (back) goBack()
    else if (helpKey) setHelpOpen(true)
    else if (key.name === "s") cycleFilter()
    else if (key.name === "g" && view !== "providers") cycleGroupMode()
    else if (key.name === "o") cycleOrder()
    else if (key.name === "tab" && view !== "providers") cycleGroupMode(key.shift ? -1 : 1)
    else if (key.name === "1" && view !== "providers") selectGroupMode("project")
    else if (key.name === "2" && view !== "providers") selectGroupMode("repo")
    else if (key.name === "3" && view !== "providers") selectGroupMode("folder")
    else if ((key.name === "slash" || key.sequence === "/") && view !== "providers") setSearching(true)
    else if (key.name === "r") void refresh()
    else if (groupDeleteKey && view === "groups") openDeletePreview("group")
    else if (key.name === "d" || deleteKey) openDeletePreview()
  })

  const visibleProviderIds = providerIds.slice(windowStart, windowStart + rowCapacity)
  const visibleGroups = groups.slice(windowStart, windowStart + rowCapacity)
  const visibleSessions = activeSessions.slice(windowStart, windowStart + rowCapacity)
  const breadcrumb = view === "providers"
    ? "Providers"
    : view === "groups"
      ? `Providers / ${providerLabel(providerId!)}`
      : `Providers / ${providerLabel(providerId!)} / ${activeGroup?.ref.label ?? "Unknown"}`

  return (
    <box
      style={{ width: "100%", height: "100%", position: "relative", flexDirection: "column", backgroundColor: "#0b0f14" }}
      onMouseMove={activateFromMouseMovement}
      onMouseDown={(event) => { lastPointerPosition.current = { x: event.x, y: event.y }; setMouseActive(true) }}
      onMouseScroll={(event) => { lastPointerPosition.current = { x: event.x, y: event.y }; setMouseActive(true) }}
    >
      <Header
        breadcrumb={breadcrumb}
        total={contextSessions.length}
        orphanCount={contextSessions.filter((session) => session.directoryExists === false).length}
        loading={loading}
        view={view}
        groupMode={groupMode}
        filterMode={filterMode}
        orderMode={orderMode}
        availableGroupModes={availableGroupModes}
        onSelectGroupMode={selectGroupMode}
        onSelectFilter={selectFilter}
        onSelectOrder={selectOrder}
      />

      <box style={{ flexGrow: 1, flexDirection: horizontal ? "row" : "column", gap: 1, paddingX: 1 }}>
        <box
          title={listTitle(view, itemCount, groupMode)}
          border
          borderColor="#263241"
          titleColor="#8bd5ca"
          onMouseScroll={scrollWithMouse}
          style={{ width: horizontal ? "64%" : "100%", height: horizontal ? "100%" : listHeight, flexDirection: "column", paddingX: 1 }}
        >
          <Row text={rowHeader(view, dimensions.width, horizontal)} color="#718096" dim />
          {view === "providers" && visibleProviderIds.map((id, index) => {
            const summary = providerSummary(filteredSessions, id)
            const absoluteIndex = windowStart + index
            return <SelectableRow key={id} active={absoluteIndex === selectedIndex} color={providerColor(id)} text={providerRow(id, summary, dimensions.width, horizontal)} onMouseOver={(event) => { if (activateFromMouseMovement(event)) setSelectedIndex(absoluteIndex) }} onMouseDown={(event) => selectWithMouse(absoluteIndex, event)} onMouseScroll={scrollWithMouse} />
          })}
          {view === "groups" && visibleGroups.map((group, index) => (
            <SelectableRow key={group.key} active={windowStart + index === selectedIndex} color={providerColor(providerId!)} text={groupRow(group, dimensions.width, horizontal)} onMouseOver={(event) => { if (activateFromMouseMovement(event)) setSelectedIndex(windowStart + index) }} onMouseDown={(event) => selectWithMouse(windowStart + index, event)} onMouseScroll={scrollWithMouse} />
          ))}
          {view === "sessions" && visibleSessions.map((session, index) => (
            <SelectableRow key={session.id} active={windowStart + index === selectedIndex} color={providerColor(session.provider)} text={sessionRow(session, dimensions.width, horizontal)} onMouseOver={(event) => { if (activateFromMouseMovement(event)) setSelectedIndex(windowStart + index) }} onMouseDown={(event) => selectWithMouse(windowStart + index, event)} onMouseScroll={scrollWithMouse} />
          ))}
          {itemCount === 0 && <Row text={loading ? "Scanning local session stores…" : "No items match the current filters."} color="#718096" />}
        </box>

        <box
          title=" Details "
          border
          borderColor="#263241"
          titleColor="#c6a0f6"
          style={{
            width: horizontal ? "36%" : "100%",
            flexGrow: horizontal ? 0 : 1,
            height: horizontal ? "100%" : "auto",
            flexDirection: "column",
            paddingX: 1,
            overflow: "hidden",
          }}
        >
          <box style={{ flexGrow: 1, flexDirection: "column", overflow: "hidden" }}>
            {view === "providers" ? (
              <ProviderDetails id={selectedProviderId} result={result} sessions={filteredSessions} />
            ) : view === "groups" ? (
              <GroupDetails group={selectedGroup} mode={groupMode} />
            ) : (
              <SessionDetails session={selectedSession} errors={result.errors} />
            )}
          </box>
          {mouseActive && !deleteTarget && (
            <DetailsActions
              view={view}
              onBack={goBack}
              onRefresh={() => void refresh()}
              onDelete={() => openDeletePreview()}
              onDeleteGroup={() => openDeletePreview("group")}
              orphanedCount={view === "providers"
                ? result.sessions.filter((session) => session.directoryExists === false).length
                : selectedGroup?.orphanCount ?? 0}
            />
          )}
          <DetailsHint view={view} />
        </box>
      </box>

      <box style={{ height: 2, flexShrink: 0, flexDirection: "column", paddingX: 1 }}>
        <Row text={searching ? `Search: ${query}█` : notice} color="#a6da95" />
        <Row text="↑/↓ move · →/Enter open · ←/Esc back · ? help · q quit" color="#718096" dim />
      </box>

      {deleteTarget && (
        <box
          zIndex={100}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#00000099",
          }}
          onMouseDown={(event) => {
            if (event.button === 0) setDeleteTarget(undefined)
          }}
        >
          <box
            title=" Delete preview "
            border
            borderColor="#f5a97f"
            titleColor="#f5a97f"
            style={{
              width: Math.max(1, Math.min(72, dimensions.width - 6)),
              height: Math.max(1, Math.min(16, dimensions.height - 4)),
              flexDirection: "column",
              paddingX: 1,
              backgroundColor: "#11151c",
              overflow: "hidden",
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <DeletePreview
              target={deleteTarget}
              demo={demo}
              showMouseActions={mouseActive}
              onConfirm={() => void confirmDelete()}
              onCancel={() => setDeleteTarget(undefined)}
            />
          </box>
        </box>
      )}

      {helpOpen && (
        <box
          zIndex={100}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#00000099",
          }}
          onMouseDown={(event) => {
            if (event.button === 0) setHelpOpen(false)
          }}
        >
          <box
            title=" Help "
            border
            borderColor="#8bd5ca"
            titleColor="#8bd5ca"
            style={{
              width: Math.max(1, Math.min(58, dimensions.width - 6)),
              height: Math.max(1, Math.min(17, dimensions.height - 4)),
              flexDirection: "column",
              paddingX: 1,
              backgroundColor: "#11151c",
              overflow: "hidden",
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <Help showMouseAction={mouseActive} onClose={() => setHelpOpen(false)} />
          </box>
        </box>
      )}
    </box>
  )
}

function Help({ showMouseAction, onClose }: { showMouseAction: boolean; onClose: () => void }) {
  return (
    <box style={{ width: "100%", height: "100%", flexDirection: "column" }}>
      <box style={{ flexGrow: 1, flexDirection: "column", overflow: "hidden" }}>
        <DetailLine label="↑/↓" value="Move selection" />
        <DetailLine label="→/Enter" value="Open provider or group" />
        <DetailLine label="←/Esc" value="Go back" />
        <DetailLine label="s" value="Cycle Show" />
        <DetailLine label="g" value="Cycle Group by" />
        <DetailLine label="o" value="Cycle Order" />
        <DetailLine label="/" value="Search sessions" />
        <DetailLine label="r" value="Refresh" />
        <DetailLine label="Del" value="Remove session or orphaned sessions" color="#ed8796" />
        <DetailLine label="Shift+Del" value="Remove every session in selected group" color="#ed8796" />
        <DetailLine label="?" value="Open or close Help" />
        <DetailLine label="q" value="Quit" />
      </box>
      <box style={{ height: showMouseAction ? 2 : 1, flexShrink: 0, flexDirection: "column" }}>
        {showMouseAction && <MouseAction label="[ Close ]" onPress={onClose} active />}
        <Row text="Press ?/Esc to close." color="#718096" dim />
      </box>
    </box>
  )
}

function DetailsHint({ view }: { view: View }) {
  const text = view === "providers"
    ? "Enter/→: browse groups · Del: review all orphaned"
    : view === "groups"
      ? "Enter/→: sessions · Del: orphaned · Shift+Del: entire group"
      : "Del: delete this session"
  return <WrappingRow text={text} color="#718096" dim />
}

function DetailsActions({
  view,
  onBack,
  onRefresh,
  onDelete,
  onDeleteGroup,
  orphanedCount,
}: {
  view: View
  onBack: () => void
  onRefresh: () => void
  onDelete: () => void
  onDeleteGroup: () => void
  orphanedCount: number
}) {
  const canReviewOrphaned = view !== "sessions" && orphanedCount > 0
  const actionRows = (canReviewOrphaned ? 1 : 0) + (view === "groups" || view === "sessions" ? 1 : 0)
  return (
    <box style={{ height: 1 + actionRows, flexShrink: 0, flexDirection: "column" }}>
      <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
        {view !== "providers" && <MouseAction label="[ Back ]" onPress={onBack} />}
        <MouseAction label="[ Refresh ]" onPress={onRefresh} />
      </box>
      {canReviewOrphaned && <MouseAction label={`[ Review ${orphanedCount} orphaned… ]`} onPress={onDelete} danger />}
      {view === "groups" && <MouseAction label="[ Delete entire group… ]" onPress={onDeleteGroup} danger />}
      {view === "sessions" && <MouseAction label="[ Delete session… ]" onPress={onDelete} danger />}
    </box>
  )
}

function Header(props: {
  breadcrumb: string
  total: number
  orphanCount: number
  loading: boolean
  view: View
  groupMode: GroupMode
  filterMode: SessionFilter
  orderMode: OrderMode
  availableGroupModes: GroupMode[]
  onSelectGroupMode: (mode: GroupMode) => void
  onSelectFilter: (mode: SessionFilter) => void
  onSelectOrder: (mode: OrderMode) => void
}) {
  return (
    <box style={{ height: 2, flexDirection: "column", paddingX: 1, overflow: "hidden" }}>
      <box style={{ width: "100%", height: 1, flexShrink: 0, flexDirection: "row", justifyContent: "center" }}>
        <text style={{ height: 1, flexShrink: 0 }} fg="#a5adcb" wrapMode="none">
          {props.breadcrumb} · {props.loading ? "scanning…" : `${props.total} sessions`} · <span fg="#ed8796">{props.orphanCount} orphaned</span>
        </text>
      </box>
      <box style={{ width: "100%", height: 1, flexShrink: 0, flexDirection: "row", justifyContent: "center" }}>
        <FilterSelector active={props.filterMode} onSelect={props.onSelectFilter} />
        {props.view !== "providers" && <SelectorSeparator />}
        {props.view !== "providers" && <GroupModeSelector modes={props.availableGroupModes} active={props.groupMode} onSelect={props.onSelectGroupMode} />}
        <SelectorSeparator />
        <OrderSelector active={props.orderMode} onSelect={props.onSelectOrder} />
      </box>
    </box>
  )
}

function SelectorSeparator() {
  return (
    <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
      <box style={{ width: 1, height: 1, flexShrink: 0 }} />
      <text style={{ height: 1, flexShrink: 0 }} fg="#4c566a" selectable={false}>·</text>
      <box style={{ width: 1, height: 1, flexShrink: 0 }} />
    </box>
  )
}

function OrderSelector({ active, onSelect }: { active: OrderMode; onSelect: (mode: OrderMode) => void }) {
  const modes: OrderMode[] = ["updated", "size", "name"]
  return (
    <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
      <text style={{ height: 1, flexShrink: 0 }} fg="#718096" selectable={false}>Order<span fg="#4c566a">(o)</span> </text>
      {modes.map((mode, index) => (
        <box key={mode} style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
          {index > 0 && <text style={{ height: 1, flexShrink: 0 }} selectable={false}> </text>}
          <text
            style={{ height: 1, flexShrink: 0 }}
            fg={mode === active ? "#8bd5ca" : "#4c566a"}
            attributes={mode === active ? ACTIVE_TAB : 0}
            selectable={false}
            onMouseDown={(event) => {
              if (event.button === 0) onSelect(mode)
            }}
          >
            {orderLabel(mode)}
          </text>
        </box>
      ))}
    </box>
  )
}

function FilterSelector({ active, onSelect }: { active: SessionFilter; onSelect: (mode: SessionFilter) => void }) {
  const modes: SessionFilter[] = ["all", "orphaned", "archived"]
  return (
    <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
      <text style={{ height: 1, flexShrink: 0 }} fg="#718096" selectable={false}>Show<span fg="#4c566a">(s)</span> </text>
      {modes.map((mode, index) => (
        <box key={mode} style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
          {index > 0 && <text style={{ height: 1, flexShrink: 0 }} selectable={false}> </text>}
          <text
            style={{ height: 1, flexShrink: 0 }}
            fg={mode === active ? "#8bd5ca" : "#4c566a"}
            attributes={mode === active ? ACTIVE_TAB : 0}
            selectable={false}
            onMouseDown={(event) => {
              if (event.button === 0) onSelect(mode)
            }}
          >
            {filterLabel(mode)}
          </text>
        </box>
      ))}
    </box>
  )
}

function GroupModeSelector({ modes, active, onSelect }: { modes: GroupMode[]; active: GroupMode; onSelect: (mode: GroupMode) => void }) {
  return (
    <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
      <text style={{ height: 1, flexShrink: 0 }} fg="#718096" selectable={false}>Group<span fg="#4c566a">(g)</span> </text>
      {modes.map((mode, index) => (
        <box key={mode} style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
          {index > 0 && <text style={{ height: 1, flexShrink: 0 }} selectable={false}> </text>}
          <text
            style={{ height: 1, flexShrink: 0 }}
            fg={mode === active ? "#8bd5ca" : "#4c566a"}
            attributes={mode === active ? ACTIVE_TAB : 0}
            selectable={false}
            onMouseDown={(event) => {
              if (event.button === 0) onSelect(mode)
            }}
          >
            {modeLabel(mode)}
          </text>
        </box>
      ))}
    </box>
  )
}

function ProviderDetails({ id, result, sessions }: { id?: ProviderId; result: LoadResult; sessions: AgentSession[] }) {
  if (!id) return <Row text="Select a provider and press Enter or →." color="#718096" />
  const summary = providerSummary(sessions, id)
  return (
    <box style={{ flexDirection: "column" }}>
      <DetailLine label="Provider" value={providerLabel(id)} color={providerColor(id)} />
      <DetailLine label="Sessions" value={String(summary.count)} />
      <DetailLine label="Orphaned" value={String(summary.orphanCount)} color={summary.orphanCount ? "#ed8796" : undefined} />
      <DetailLine label="Active" value={String(summary.activeCount)} />
      <DetailLine label="Known size" value={formatBytes(summary.sizeBytes)} />
      <DetailLine label="Last updated" value={formatDate(summary.updatedAt)} />
      {result.errors[id] && <Row text={result.errors[id]!} color="#ed8796" />}
    </box>
  )
}

function GroupDetails({ group, mode }: { group?: SessionGroup; mode: GroupMode }) {
  if (!group) return <Row text="No group selected." color="#718096" />
  return (
    <box style={{ flexDirection: "column" }}>
      <DetailLine label={modeLabel(mode)} value={group.ref.label} color="#c6a0f6" />
      <DetailLine label="Path" value={group.ref.path || "unknown"} />
      <DetailLine label="Sessions" value={String(group.sessions.length)} />
      <DetailLine label="Orphaned" value={String(group.orphanCount)} color={group.orphanCount ? "#ed8796" : undefined} />
      <DetailLine label="Active" value={String(group.activeCount)} color={group.activeCount ? "#f5a97f" : undefined} />
      <DetailLine label="Known size" value={formatBytes(group.sizeBytes)} />
      <DetailLine label="Last updated" value={formatDate(group.updatedAt)} />
    </box>
  )
}

function SessionDetails({ session, errors }: { session?: AgentSession; errors: LoadResult["errors"] }) {
  if (!session) {
    return (
      <box style={{ flexDirection: "column" }}>
        <Row text="Select a session to inspect it." color="#718096" />
        {Object.entries(errors).map(([provider, error]) => <Row key={provider} text={`${provider}: ${error}`} color="#ed8796" />)}
      </box>
    )
  }
  const rows: Array<{ label: string; value: string; color?: string }> = [
    { label: "Provider", value: providerLabel(session.provider), color: providerColor(session.provider) },
    { label: "Title", value: session.title },
    { label: "ID", value: session.id },
    { label: "Directory", value: session.directory || "unknown", color: session.directoryExists === false ? "#ed8796" : undefined },
    { label: "Directory state", value: directoryState(session.directoryExists), color: session.directoryExists === false ? "#ed8796" : undefined },
    { label: "Updated", value: formatDate(session.updatedAt) },
    { label: "Created", value: formatDate(session.createdAt) },
    { label: "Transcript", value: formatBytes(session.sizeBytes) },
    { label: "Status", value: session.status },
    { label: "Archived", value: session.archived ? "yes" : "no" },
  ]
  return (
    <box style={{ flexDirection: "column" }}>
      {rows.map((row) => <DetailLine key={row.label} {...row} />)}
    </box>
  )
}

function DeletePreview({
  target,
  demo,
  showMouseActions,
  onConfirm,
  onCancel,
}: {
  target: DeleteTarget
  demo: boolean
  showMouseActions: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const plan = target.plan
  const executable = plan.supported && !demo
  const blocked = !plan.supported
  const commands = "commands" in plan ? plan.commands : plan.command ? [plan.command] : []
  const name = target.type === "group"
    ? `${target.group.ref.label} (${target.group.sessions.length} sessions)`
    : target.type === "orphaned"
      ? `${target.label} (${target.plan.candidateCount})`
      : target.session.title
  return (
    <box style={{ width: "100%", height: "100%", flexDirection: "column" }}>
      <box style={{ flexGrow: 1, flexDirection: "column", overflow: "hidden" }}>
        <Row text="Permanent operation" color="#ed8796" bold />
        <Row text={name} color="#cad3f5" />
        <Spacer />
        <Row text={blocked ? "Reason" : "Operation"} color="#718096" bold />
        <WrappedRow text={plan.description} color="#a5adcb" lines={blocked ? 3 : 2} />
        {blocked && commands.length > 0 && (
          <>
            <Spacer />
            <Row text="Safe alternative" color="#718096" bold />
          </>
        )}
        {commands.slice(0, blocked ? 1 : 4).map((command, index) => blocked
          ? <WrappedRow key={index} text={`$ ${command.join(" ")}`} color="#f5bde6" lines={3} charWrap />
          : <Row key={index} text={`$ ${command.join(" ")}`} color="#f5bde6" />)}
        {!blocked && commands.length > 4 && <Row text={`…and ${commands.length - 4} more commands`} color="#f5bde6" />}
        {plan.cascadesToChildren && <Row text="Includes child/descendant sessions." color="#f5a97f" />}
        {"mayDeleteAdditionalData" in plan && plan.mayDeleteAdditionalData && <Row text="May delete additional provider-managed project state." color="#ed8796" bold />}
        {target.type === "orphaned" && target.plan.blockedProviders.length > 0 && (
          <Row text={`Skipped providers: ${target.plan.blockedProviders.join(", ")}`} color="#eed49f" />
        )}
      </box>
      <box style={{ height: showMouseActions ? 2 : 1, flexShrink: 0, flexDirection: "column" }}>
        {showMouseActions && (
          <box style={{ height: 1, flexShrink: 0, flexDirection: "row" }}>
            {blocked ? (
              <MouseAction label="[ Close ]" onPress={onCancel} active />
            ) : (
              <>
                <MouseAction label="[ Confirm ]" onPress={onConfirm} danger={executable} />
                <MouseAction label="[ Cancel ]" onPress={onCancel} active />
              </>
            )}
          </box>
        )}
        <Row
          text={blocked
            ? "Blocked · Press n/Esc to close."
            : executable
              ? "Press y to execute, n/Esc to cancel."
              : "Demo mode: y only closes this preview; nothing can be deleted."}
          color={executable ? "#ed8796" : "#eed49f"}
          bold
        />
      </box>
    </box>
  )
}

function SelectableRow({
  active,
  color,
  text,
  onMouseOver,
  onMouseDown,
  onMouseScroll,
}: {
  active: boolean
  color: string
  text: string
  onMouseOver: (event: TuiMouseEvent) => void
  onMouseDown: (event: TuiMouseEvent) => void
  onMouseScroll: (event: TuiMouseEvent) => void
}) {
  return (
    <text
      style={{ height: 1, flexShrink: 0 }}
      selectable={false}
      fg={active ? "#071015" : color}
      bg={active ? "#8bd5ca" : "#0b0f14"}
      attributes={active ? BOLD : 0}
      wrapMode="none"
      truncate
      onMouseOver={onMouseOver}
      onMouseDown={onMouseDown}
      onMouseScroll={onMouseScroll}
    >
      {text}
    </text>
  )
}

function MouseAction({
  label,
  onPress,
  active,
  danger,
}: {
  label: string
  onPress: () => void
  active?: boolean
  danger?: boolean
}) {
  return (
    <text
      style={{ height: 1, flexShrink: 0, marginRight: 1 }}
      selectable={false}
      fg={danger ? "#ed8796" : active ? "#8bd5ca" : "#a5adcb"}
      attributes={active || danger ? BOLD : 0}
      wrapMode="none"
      onMouseDown={(event) => {
        if (event.button !== 0) return
        event.stopPropagation()
        onPress()
      }}
    >
      {label}
    </text>
  )
}

function Row({ text, color, dim, bold }: { text: string; color: string; dim?: boolean; bold?: boolean }) {
  return <text style={{ height: 1, flexShrink: 0 }} fg={color} attributes={bold ? BOLD : dim ? DIM : 0} wrapMode="none" truncate>{text}</text>
}

function WrappingRow({ text, color, dim, bold }: { text: string; color: string; dim?: boolean; bold?: boolean }) {
  return (
    <text
      style={{ flexShrink: 0 }}
      fg={color}
      attributes={bold ? BOLD : dim ? DIM : 0}
      wrapMode="word"
      selectable={false}
    >
      {text}
    </text>
  )
}

function Spacer() {
  return <text style={{ height: 1, flexShrink: 0 }} selectable={false}> </text>
}

function WrappedRow({
  text,
  color,
  lines,
  charWrap,
}: {
  text: string
  color: string
  lines: number
  charWrap?: boolean
}) {
  return (
    <text
      style={{ height: lines, flexShrink: 0 }}
      fg={color}
      wrapMode={charWrap ? "char" : "word"}
      selectable={false}
    >
      {text}
    </text>
  )
}

function DetailLine({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <text style={{ height: 1, flexShrink: 0 }} wrapMode="none" truncate>
      <span fg="#718096" attributes={DIM}>{pad(label, 16)}</span>
      <span fg={color || "#cad3f5"}>{value}</span>
    </text>
  )
}

function listTitle(view: View, count: number, mode: GroupMode): string {
  return view === "providers" ? ` Providers ${count} ` : view === "groups" ? ` ${modeLabel(mode)} groups ${count} ` : ` Sessions ${count} `
}

function rowHeader(view: View, width: number, horizontal: boolean): string {
  const usable = horizontal ? Math.floor(width * 0.64) - 6 : width - 6
  if (view === "providers") return `${pad("PROVIDER", 12)} ${pad("SESSIONS", 10)} ${pad("ORPHANED", 10)} ${pad("ACTIVE", 9)} SIZE`
  if (view === "groups") return `${pad("GROUP", Math.max(12, usable - 39))} ${pad("SESSIONS", 9)} ${pad("ORPHAN", 8)} ${pad("UPDATED", 10)} SIZE`
  return `${pad("STATE", 9)} ${pad("UPDATED", 10)} ${pad("SIZE", 9)} ${pad("TITLE", Math.max(10, usable - 31))}`
}

function providerRow(id: ProviderId, summary: ReturnType<typeof providerSummary>, width: number, horizontal: boolean): string {
  void width; void horizontal
  return `${pad(providerLabel(id), 12)} ${pad(String(summary.count), 10)} ${pad(String(summary.orphanCount), 10)} ${pad(String(summary.activeCount), 9)} ${formatBytes(summary.sizeBytes)}`
}

function groupRow(group: SessionGroup, width: number, horizontal: boolean): string {
  const usable = horizontal ? Math.floor(width * 0.64) - 6 : width - 6
  return `${pad(group.ref.label, Math.max(12, usable - 39))} ${pad(String(group.sessions.length), 9)} ${pad(String(group.orphanCount), 8)} ${pad(relativeTime(group.updatedAt), 10)} ${formatBytes(group.sizeBytes)}`
}

function sessionRow(session: AgentSession, width: number, horizontal: boolean): string {
  const usable = horizontal ? Math.floor(width * 0.64) - 6 : width - 6
  const state = session.directoryExists === false ? "ORPHAN" : session.status === "active" ? "ACTIVE" : session.archived ? "ARCHIVE" : "ok"
  return `${pad(state, 9)} ${pad(relativeTime(session.updatedAt), 10)} ${pad(formatBytes(session.sizeBytes), 9)} ${pad(session.title, Math.max(10, usable - 31))}`
}

function pad(value: string, width: number): string {
  if (value.length > width) return `${value.slice(0, Math.max(0, width - 1))}…`
  return value.padEnd(width)
}

function providerLabel(provider: ProviderId): string {
  return provider === "claude" ? "Claude Code" : provider === "opencode" ? "OpenCode" : "Codex"
}

function providerColor(provider: ProviderId): string {
  return provider === "claude" ? "#f5a97f" : provider === "opencode" ? "#a6da95" : "#89b4fa"
}

function modeLabel(mode: GroupMode): string {
  return mode === "repo" ? "Repository" : mode[0]!.toUpperCase() + mode.slice(1)
}

function filterLabel(mode: SessionFilter): string {
  return mode[0]!.toUpperCase() + mode.slice(1)
}

function orderLabel(mode: OrderMode): string {
  return mode[0]!.toUpperCase() + mode.slice(1)
}

function compareProviders(left: ProviderId, right: ProviderId, sessions: AgentSession[], order: OrderMode): number {
  const leftSummary = providerSummary(sessions, left)
  const rightSummary = providerSummary(sessions, right)
  const ordered = order === "updated"
    ? compareOptionalDescending(leftSummary.updatedAt, rightSummary.updatedAt)
    : order === "size"
      ? compareOptionalDescending(leftSummary.sizeBytes, rightSummary.sizeBytes)
      : compareNames(providerLabel(left), providerLabel(right))
  return ordered || compareNames(providerLabel(left), providerLabel(right))
}

function compareGroups(left: SessionGroup, right: SessionGroup, order: OrderMode): number {
  const ordered = order === "updated"
    ? compareOptionalDescending(left.updatedAt, right.updatedAt)
    : order === "size"
      ? compareOptionalDescending(left.sizeBytes, right.sizeBytes)
      : compareNames(left.ref.label, right.ref.label)
  return ordered || compareNames(left.ref.label, right.ref.label)
}

function compareSessions(left: AgentSession, right: AgentSession, order: OrderMode): number {
  const ordered = order === "updated"
    ? compareOptionalDescending(left.updatedAt ?? left.createdAt, right.updatedAt ?? right.createdAt)
    : order === "size"
      ? compareOptionalDescending(left.sizeBytes, right.sizeBytes)
      : compareNames(left.title, right.title)
  return ordered || compareNames(left.title, right.title)
}

function compareOptionalDescending(left: number | undefined, right: number | undefined): number {
  if (left === undefined) return right === undefined ? 0 : 1
  if (right === undefined) return -1
  return right - left
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base" })
}

function matchesFilter(session: AgentSession, mode: SessionFilter): boolean {
  if (mode === "orphaned") return session.directoryExists === false
  if (mode === "archived") return session.archived
  return true
}

function directoryState(exists: boolean | null): string {
  return exists === true ? "exists" : exists === false ? "missing / orphaned" : "unknown"
}

function formatDate(value: number | undefined): string {
  return value ? new Date(value).toLocaleString() : "unknown"
}

function relativeTime(value: number | undefined): string {
  if (!value) return "unknown"
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1_000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function formatBytes(value: number | undefined): string {
  if (value === undefined) return "—"
  if (value < 1_024) return `${value} B`
  if (value < 1_048_576) return `${(value / 1_024).toFixed(1)} KB`
  if (value < 1_073_741_824) return `${(value / 1_048_576).toFixed(1)} MB`
  return `${(value / 1_073_741_824).toFixed(1)} GB`
}
