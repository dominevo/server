/**
 * The client's tiered READ of `logs.query`, for the tools that need raw lines (`client_logs`, the
 * debug report, the report recipes): the in-RAM ring first, the persisted default destination when
 * the ring does not reach back to the window start. The `ops_logs` tool itself, with its grouping,
 * its tier choice and its context mode, is the hub's (`system.readLogs`).
 */
import type { HubClient } from '@dominevo/develop'
import { z } from 'zod'
import { readQuery } from './ops-hub.js'

const LevelSchema = z.enum(['debug', 'info', 'warn', 'error'])
export type LogLevel = z.infer<typeof LevelSchema>

const LogEntrySchema = z.looseObject({
  timestamp: z.string(),
  level: z.string(),
  scope: z.string().optional(),
  message: z.string(),
  tags: z.record(z.string(), z.string().optional()).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
})
export type LogEntry = z.infer<typeof LogEntrySchema>

const LogPageSchema = z.looseObject({
  entries: z.array(LogEntrySchema),
  done: z.boolean(),
  source: z.string(),
})

const LogSourcesSchema = z.array(
  z.looseObject({
    addonId: z.string(),
    readable: z.boolean(),
    isDefault: z.boolean(),
  }),
)

export const RING_SOURCE = 'ring'
export const FETCH_LIMIT = 500

/** What a tier read filters on; the hub's `ops_logs` arguments are a superset. */
export interface TierFilter {
  readonly deviceId?: number
  readonly addonId?: string
  readonly nodeId?: string
  readonly level?: LogLevel
}

function tagsOf(args: TierFilter): {
  deviceId?: string
  addonId?: string
  nodeId?: string
} {
  return {
    ...(args.deviceId !== undefined ? { deviceId: String(args.deviceId) } : {}),
    ...(args.addonId ? { addonId: args.addonId } : {}),
    ...(args.nodeId ? { nodeId: args.nodeId } : {}),
  }
}

export interface PageQuery {
  readonly source: string
  readonly since: number
  readonly until: number
  readonly args: TierFilter
  readonly text?: string
  readonly limit: number
  readonly tags?: { readonly [tag: string]: string }
}

function pageInput(q: PageQuery): { [key: string]: unknown } {
  const tags = q.tags ?? tagsOf(q.args)
  return {
    source: q.source,
    since: q.since,
    until: q.until,
    limit: q.limit,
    ...(q.args.level ? { level: q.args.level } : {}),
    ...(Object.keys(tags).length > 0 ? { tags } : {}),
    ...(q.text ? { text: q.text } : {}),
  }
}

const toMs = (iso: string): number => Date.parse(iso)

/** The ring covers the window when its oldest line is at or before the window start. */
function ringCovers(entries: readonly LogEntry[], since: number, limit: number): boolean {
  if (entries.length >= limit) return false
  if (entries.length === 0) return false
  const oldest = Math.min(...entries.map((e) => toMs(e.timestamp)))
  return oldest <= since
}

type TierPage = z.infer<typeof LogPageSchema>

/**
 * The tiered read: the ring first; the persisted default destination when the
 * ring does not reach back to the start of the window. `tried` and
 * `unavailable` are filled as tiers are asked, so the caller can say which one
 * answered and which could not.
 */
export function makeTierQuery(
  client: HubClient,
  tried: string[],
  unavailable: { [part: string]: string },
): (q: Omit<PageQuery, 'source'>) => Promise<{ tier: string; page: TierPage } | null> {
  const fetchTier = async (
    source: string,
    q: Omit<PageQuery, 'source'>,
  ): Promise<TierPage | null> => {
    tried.push(source === RING_SOURCE ? RING_SOURCE : `persisted:${source}`)
    const read = await readQuery(client, 'logs.query', pageInput({ ...q, source }), LogPageSchema)
    if (!read.ok) {
      unavailable[source] = read.reason
      return null
    }
    return read.value
  }

  const persistedSource = async (): Promise<string | null> => {
    const sources = await readQuery(client, 'logs.sources', undefined, LogSourcesSchema)
    if (!sources.ok) {
      unavailable['logs.sources'] = sources.reason
      return null
    }
    return sources.value.find((s) => s.isDefault && s.readable)?.addonId ?? null
  }

  return async (q) => {
    const ring = await fetchTier(RING_SOURCE, q)
    if (ring && ringCovers(ring.entries, q.since, q.limit)) return { tier: RING_SOURCE, page: ring }
    const persisted = await persistedSource()
    if (persisted !== null) {
      const page = await fetchTier(persisted, q)
      if (page) return { tier: `persisted:${persisted}`, page }
    }
    // The ring is all there is: its answer stands, flagged by `tier`.
    return ring ? { tier: RING_SOURCE, page: ring } : null
  }
}

/** One camera's log lines in a window, through the tiers. Never throws. */
export interface LogWindow {
  readonly tier: string
  readonly tiersTried: readonly string[]
  readonly entries: readonly LogEntryView[]
  /** True when the page was cut by the line cap: older lines exist. */
  readonly partial: boolean
  readonly unavailable: { readonly [part: string]: string }
}

export type LogEntryView = LogEntry

export async function readLogWindow(
  client: HubClient,
  args: { readonly deviceId: number; readonly sinceMs: number; readonly untilMs: number },
): Promise<LogWindow> {
  const tried: string[] = []
  const unavailable: { [part: string]: string } = {}
  const query = makeTierQuery(client, tried, unavailable)
  const answered = await query({
    since: args.sinceMs,
    until: args.untilMs,
    args: { deviceId: args.deviceId },
    limit: FETCH_LIMIT,
  })
  if (answered === null) {
    return { tier: 'none', tiersTried: tried, entries: [], partial: false, unavailable }
  }
  return {
    tier: answered.tier,
    tiersTried: tried,
    entries: answered.page.entries,
    partial: !answered.page.done || answered.page.entries.length >= FETCH_LIMIT,
    unavailable,
  }
}
