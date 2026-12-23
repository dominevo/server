/**
 * net-session — which hosts a person has open and where they were on each, pure. A host is a "folder" at the
 * top of the app: its section (Terminal, Files, Tools or Host settings), its shells (each remembers the hub's
 * session id so a return can re-attach) and the share it browses. The whole session is kept on the device
 * (`useKitStorage`) so the app reopens on the last page used. Nothing here draws, and nothing is written to the hub.
 */
import { shellAllowance, type ShellAllowance, type ShellLimits } from './net-limits.js'

export type HostSection = 'terminal' | 'files' | 'tools' | 'settings'

export interface ShellRef {
  /** A local key for the shell, stable across launches. */
  readonly id: string
  readonly sessionId: string | null
  readonly graceMs: number | null
  readonly lastSeenAt: number | null
  /** How it ended, until the person presses New shell. */
  readonly end: 'exited' | 'gone' | null
}

export interface HostTab {
  readonly hostId: string
  readonly section: HostSection
  readonly shells: readonly ShellRef[]
  readonly activeShell: string | null
  readonly shareId: string | null
}

export interface NetSession {
  readonly tabs: readonly HostTab[]
  /** The host on screen; `null` = the host picker as a page. */
  readonly active: string | null
}

/** The slice of a host this module reads. */
export interface HostLike {
  readonly id: string
  readonly terminal: { readonly ssh: boolean }
  readonly shares: readonly { readonly id: string }[]
}

export function emptySession(): NetSession {
  return { tabs: [], active: null }
}

/** Terminal when ssh is on, else Files on the first share; a host with neither opens its settings to be finished. */
export function defaultSection(host: HostLike): HostSection {
  if (host.terminal.ssh) return 'terminal'
  return host.shares.length > 0 ? 'files' : 'settings'
}

const newShell = (id: string): ShellRef => ({
  id,
  sessionId: null,
  graceMs: null,
  lastSeenAt: null,
  end: null,
})

function mapTab(
  session: NetSession,
  hostId: string,
  change: (tab: HostTab) => HostTab,
): NetSession {
  return { ...session, tabs: session.tabs.map((t) => (t.hostId === hostId ? change(t) : t)) }
}

export function openHost(session: NetSession, host: HostLike, nextId: () => string): NetSession {
  if (session.tabs.some((t) => t.hostId === host.id)) return { ...session, active: host.id }
  const section = defaultSection(host)
  const first = host.terminal.ssh ? [newShell(nextId())] : []
  const tab: HostTab = {
    hostId: host.id,
    section,
    shells: first,
    activeShell: first[0]?.id ?? null,
    shareId: host.shares[0]?.id ?? null,
  }
  return { tabs: [...session.tabs, tab], active: host.id }
}

export function selectHost(session: NetSession, hostId: string | null): NetSession {
  return hostId === null || session.tabs.some((t) => t.hostId === hostId)
    ? { ...session, active: hostId }
    : session
}

export function closeHost(session: NetSession, hostId: string): NetSession {
  const index = session.tabs.findIndex((t) => t.hostId === hostId)
  if (index < 0) return session
  const tabs = session.tabs.filter((t) => t.hostId !== hostId)
  const active =
    session.active !== hostId
      ? session.active
      : (tabs[Math.min(index, tabs.length - 1)]?.hostId ?? null)
  return { tabs, active }
}

export function setSection(session: NetSession, hostId: string, section: HostSection): NetSession {
  return mapTab(session, hostId, (t) => ({ ...t, section }))
}

export function selectShare(session: NetSession, hostId: string, shareId: string): NetSession {
  return mapTab(session, hostId, (t) => ({ ...t, shareId }))
}

export function selectShell(session: NetSession, hostId: string, shellId: string): NetSession {
  return mapTab(session, hostId, (t) =>
    t.shells.some((s) => s.id === shellId) ? { ...t, activeShell: shellId } : t,
  )
}

export function hostShellCount(session: NetSession, hostId: string): number {
  return session.tabs.find((t) => t.hostId === hostId)?.shells.length ?? 0
}
export function totalShellCount(session: NetSession): number {
  return session.tabs.reduce((n, t) => n + t.shells.length, 0)
}

export type AddShellResult =
  | { readonly kind: 'added'; readonly session: NetSession; readonly shellId: string }
  | { readonly kind: 'refused'; readonly scope: 'host' | 'user'; readonly max: number }

/** Adds a shell unless the limits (the hub's, once known) say the host or the person is full. */
export function addShell(
  session: NetSession,
  hostId: string,
  nextId: () => string,
  limits: ShellLimits,
): AddShellResult {
  const allowance: ShellAllowance = shellAllowance(limits, {
    onHost: hostShellCount(session, hostId),
    ofUser: totalShellCount(session),
  })
  if (!allowance.ok) return { kind: 'refused', scope: allowance.scope, max: allowance.max }
  const shell = newShell(nextId())
  return {
    kind: 'added',
    shellId: shell.id,
    session: mapTab(session, hostId, (t) => ({
      ...t,
      shells: [...t.shells, shell],
      activeShell: shell.id,
    })),
  }
}

/** A shell the hub holds, as `adoptShell` takes it: its id and how long the hub keeps it when nothing shows it. */
export interface HeldShellRef {
  readonly sessionId: string
  readonly graceMs: number
}

/** A shell the hub already holds (opened on another device), shown here: its machine opens and the shell re-attaches. */
export function adoptShell(
  session: NetSession,
  host: HostLike,
  held: HeldShellRef,
  nextId: () => string,
  now: number,
): NetSession {
  const existing = session.tabs.find((t) => t.hostId === host.id)
  const already = existing?.shells.find((s) => s.sessionId === held.sessionId)
  if (existing !== undefined && already !== undefined)
    return {
      ...mapTab(session, host.id, (t) => ({ ...t, section: 'terminal', activeShell: already.id })),
      active: host.id,
    }
  const shell: ShellRef = {
    id: nextId(),
    sessionId: held.sessionId,
    graceMs: held.graceMs,
    lastSeenAt: now,
    end: null,
  }
  if (existing === undefined) {
    const tab: HostTab = {
      hostId: host.id,
      section: 'terminal',
      shells: [shell],
      activeShell: shell.id,
      shareId: host.shares[0]?.id ?? null,
    }
    return { tabs: [...session.tabs, tab], active: host.id }
  }
  return {
    ...mapTab(session, host.id, (t) => ({
      ...t,
      section: 'terminal',
      shells: [...t.shells, shell],
      activeShell: shell.id,
    })),
    active: host.id,
  }
}

export function removeShell(session: NetSession, hostId: string, shellId: string): NetSession {
  return mapTab(session, hostId, (t) => {
    const shells = t.shells.filter((s) => s.id !== shellId)
    const activeShell =
      t.activeShell === shellId ? (shells[shells.length - 1]?.id ?? null) : t.activeShell
    return { ...t, shells, activeShell }
  })
}

function mapShell(
  session: NetSession,
  hostId: string,
  shellId: string,
  change: (shell: ShellRef) => ShellRef,
): NetSession {
  return mapTab(session, hostId, (t) => ({
    ...t,
    shells: t.shells.map((s) => (s.id === shellId ? change(s) : s)),
  }))
}

export function bindSession(
  session: NetSession,
  hostId: string,
  shellId: string,
  bound: { readonly sessionId: string; readonly graceMs: number; readonly now: number },
): NetSession {
  return mapShell(session, hostId, shellId, (s) => ({
    ...s,
    sessionId: bound.sessionId,
    graceMs: bound.graceMs,
    lastSeenAt: bound.now,
    end: null,
  }))
}

export function touchShell(
  session: NetSession,
  hostId: string,
  shellId: string,
  now: number,
): NetSession {
  return mapShell(session, hostId, shellId, (s) =>
    s.sessionId === null ? s : { ...s, lastSeenAt: now },
  )
}

export function markEnd(
  session: NetSession,
  hostId: string,
  shellId: string,
  end: 'exited' | 'gone',
): NetSession {
  return mapShell(session, hostId, shellId, (s) => ({
    ...s,
    sessionId: null,
    graceMs: null,
    lastSeenAt: null,
    end,
  }))
}

/** A person's new shell after "New shell": the old end is forgotten. */
export function clearEnd(session: NetSession, hostId: string, shellId: string): NetSession {
  return mapShell(session, hostId, shellId, (s) => ({ ...s, end: null, sessionId: null }))
}

/** Drops the hosts the hub no longer lists. Only call it with a list that ANSWERED. */
export function pruneHosts(session: NetSession, hostIds: readonly string[]): NetSession {
  const tabs = session.tabs.filter((t) => hostIds.includes(t.hostId))
  if (tabs.length === session.tabs.length) return session
  const active =
    session.active !== null && tabs.some((t) => t.hostId === session.active)
      ? session.active
      : (tabs[0]?.hostId ?? null)
  return { tabs, active }
}

export function lastPage(
  session: NetSession,
): { readonly hostId: string; readonly section: HostSection } | null {
  const tab = session.tabs.find((t) => t.hostId === session.active)
  return tab === undefined ? null : { hostId: tab.hostId, section: tab.section }
}

/** Shells with a live session: closing their host ends them, so the person is asked first. */
export function attachedShells(tab: HostTab): number {
  return tab.shells.filter((s) => s.sessionId !== null).length
}

// ── On the device ───────────────────────────────────────────────────────────

/** The slice of the kit's `useKitStorage` this module uses. */
export interface KitKv {
  readonly ready: boolean
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
}

const STORAGE_KEY = 'session.v1'
const VERSION = 1
const SECTIONS: readonly HostSection[] = ['terminal', 'files', 'tools', 'settings']

export function serializeSession(session: NetSession): string {
  return JSON.stringify({ version: VERSION, tabs: session.tabs, active: session.active })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function parseShell(raw: unknown): ShellRef | null {
  if (!isRecord(raw)) return null
  const id = str(raw['id'])
  if (id === null) return null
  const end = raw['end']
  return {
    id,
    sessionId: str(raw['sessionId']),
    graceMs: num(raw['graceMs']),
    lastSeenAt: num(raw['lastSeenAt']),
    end: end === 'exited' || end === 'gone' ? end : null,
  }
}

function parseTab(raw: unknown): HostTab | null {
  if (!isRecord(raw)) return null
  const hostId = str(raw['hostId'])
  const section = SECTIONS.find((s) => s === raw['section'])
  if (hostId === null || section === undefined) return null
  const shells = Array.isArray(raw['shells'])
    ? raw['shells'].map(parseShell).filter((s): s is ShellRef => s !== null)
    : []
  const activeShell = str(raw['activeShell'])
  return {
    hostId,
    section,
    shells,
    activeShell: shells.some((s) => s.id === activeShell) ? activeShell : (shells[0]?.id ?? null),
    shareId: str(raw['shareId']),
  }
}

/** A stored session; anything unreadable is an empty one (the app then opens on the picker). */
export function parseSession(text: string): NetSession {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return emptySession()
  }
  if (!isRecord(raw) || raw['version'] !== VERSION || !Array.isArray(raw['tabs']))
    return emptySession()
  const tabs = raw['tabs'].map(parseTab).filter((t): t is HostTab => t !== null)
  const active = str(raw['active'])
  return { tabs, active: tabs.some((t) => t.hostId === active) ? active : null }
}

export async function loadSession(kv: KitKv): Promise<NetSession> {
  if (!kv.ready) return emptySession()
  try {
    const text = await kv.getItem(STORAGE_KEY)
    return text === null ? emptySession() : parseSession(text)
  } catch {
    return emptySession()
  }
}

export async function saveSession(kv: KitKv, session: NetSession): Promise<void> {
  if (!kv.ready) return
  await kv.setItem(STORAGE_KEY, serializeSession(session))
}

const HOST_SECTIONS: readonly HostSection[] = ['terminal', 'files', 'tools', 'settings']

/** A section id from a UI callback (a plain string) narrowed without a cast. */
export function isHostSection(id: string): id is HostSection {
  return HOST_SECTIONS.some((s) => s === id)
}
