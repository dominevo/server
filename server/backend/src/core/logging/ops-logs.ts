/**
 * `system.readLogs` (tool `ops_logs`): the hub's recent log lines for a device, addon, node, level
 * or text, grouped with counts, or the lines around the first mention of an id.
 *
 * Two tiers answer: the in-RAM ring (recent, fast) and the persisted default destination. The ring
 * is asked first; when it does not reach back to the start of the window, the persisted tier is
 * asked, and the answer says which tier it came from, how far back each reaches and which one could
 * not be read.
 *
 * Scrubbing: a line was redacted when it was LOGGED (`redactLogEntry`, before the ring, any
 * destination or any subscriber), so both tiers hold scrubbed lines. This module adds a second net
 * (`redactLogText` on every message that leaves) and never returns `meta`.
 *
 * Bounds: the window is at most 24 h, one tier read at most 500 rows inside a time budget, a message
 * at most 600 characters (a cut one is counted), the group list at most 40 (the cut is counted),
 * context at most 50 lines a side.
 */
import { redactLogText } from '@dominevo/server/system'
import {
  failureCodeOf,
  groupLogEntries,
  OPS_LOGS_AROUND_LOOKUP_LIMIT,
  OPS_LOGS_CONTEXT_RADIUS_MS,
  OPS_LOGS_DEFAULT_CONTEXT_LINES,
  OPS_LOGS_DEFAULT_WINDOW_MINUTES,
  OPS_LOGS_FETCH_LIMIT,
  OPS_LOGS_GROUP_LIMIT,
  OPS_LOGS_MAX_CONTEXT_LINES,
  OPS_LOGS_MAX_WINDOW_MINUTES,
  OPS_LOGS_MESSAGE_CHAR_LIMIT,
  OPS_LOGS_READ_BUDGET_MS,
  type LogReadEntry,
  type LogReadQuery,
  type OpsLogLine,
  type OpsLogsArgs,
  type OpsLogsResult,
  type ReadFailureCode,
} from '@dominevo/types'
import type { LogHistoryPage } from './log-history.js'

export const OPS_LOGS_RING = 'ring'

/** What the hub needs to read logs; the real one is wired in `ops-logs.provider.ts`. */
export interface OpsLogsPorts {
  /** One page from `ring` or a destination addon id. Throws when the source cannot answer. */
  readonly readPage: (source: string, query: LogReadQuery) => Promise<LogHistoryPage>
  /** The readable default persisted destination, or null when there is none. Throws on a failed read. */
  readonly persistedSource: () => Promise<{
    readonly addonId: string
    readonly retentionDays: number | null
  } | null>
  /** Epoch ms of the oldest line the ring holds, or null when it is empty. */
  readonly ringOldestMs: () => number | null
  /** The original error text goes here (tagged by the caller), never into the answer. */
  readonly logFailure: (part: string, error: unknown) => void
}

interface TierAnswer {
  readonly tier: string
  readonly page: LogHistoryPage
  /** True when only the ring answered and it does not reach the window start: older lines may exist. */
  readonly reachShort: boolean
}

interface Collector {
  readonly tried: string[]
  readonly unavailable: { [part: string]: ReadFailureCode }
  bytes: number
  persistedRetentionDays: number | null
}

interface LineView {
  readonly timestamp: string
  readonly timestampMs: number
  readonly level: string
  readonly scope: string | undefined
  readonly message: string
  readonly tags: { [tag: string]: string }
}

interface QueryShape {
  readonly since: number
  readonly until: number
  readonly limit: number
  readonly text?: string
  /** Replaces the device filter taken from the arguments (the context read). */
  readonly deviceId?: number
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

function filtersOf(
  args: OpsLogsArgs,
): Pick<LogReadQuery, 'deviceId' | 'fromAddonId' | 'tags' | 'level'> {
  return {
    ...(args.deviceId !== undefined ? { deviceId: args.deviceId } : {}),
    ...(args.addonId ? { fromAddonId: args.addonId } : {}),
    ...(args.nodeId ? { tags: { nodeId: args.nodeId } } : {}),
    ...(args.level ? { level: args.level } : {}),
  }
}

function queryOf(args: OpsLogsArgs, shape: QueryShape): LogReadQuery {
  const filters = filtersOf(args)
  return {
    ...filters,
    ...(shape.deviceId !== undefined ? { deviceId: shape.deviceId } : {}),
    ...(shape.text ? { text: shape.text } : {}),
    since: shape.since,
    until: shape.until,
    limit: shape.limit,
    budgetMs: OPS_LOGS_READ_BUDGET_MS,
  }
}

/** The ring covers the window when its oldest line is at or before the window start. */
function ringCovers(entries: readonly LogReadEntry[], since: number, limit: number): boolean {
  if (entries.length >= limit || entries.length === 0) return false
  return Math.min(...entries.map((e) => e.timestamp)) <= since
}

async function fetchTier(
  ports: OpsLogsPorts,
  collector: Collector,
  source: string,
  part: 'ring' | 'persisted',
  query: LogReadQuery,
): Promise<LogHistoryPage | null> {
  collector.tried.push(source === OPS_LOGS_RING ? OPS_LOGS_RING : `persisted:${source}`)
  try {
    const page = await ports.readPage(source, query)
    collector.bytes += page.scannedBytes
    return page
  } catch (error) {
    ports.logFailure(part, error)
    collector.unavailable[part] = failureCodeOf(errorText(error))
    return null
  }
}

async function persistedSource(ports: OpsLogsPorts, collector: Collector): Promise<string | null> {
  try {
    const found = await ports.persistedSource()
    collector.persistedRetentionDays = found?.retentionDays ?? null
    return found?.addonId ?? null
  } catch (error) {
    ports.logFailure('sources', error)
    collector.unavailable['sources'] = failureCodeOf(errorText(error))
    return null
  }
}

async function askTiers(
  ports: OpsLogsPorts,
  collector: Collector,
  args: OpsLogsArgs,
  shape: QueryShape,
): Promise<TierAnswer | null> {
  const query = queryOf(args, shape)
  const ring = await fetchTier(ports, collector, OPS_LOGS_RING, 'ring', query)
  if (ring && ringCovers(ring.entries, shape.since, shape.limit)) {
    return { tier: OPS_LOGS_RING, page: ring, reachShort: false }
  }
  const persisted = await persistedSource(ports, collector)
  if (persisted !== null) {
    const page = await fetchTier(ports, collector, persisted, 'persisted', query)
    if (page) return { tier: `persisted:${persisted}`, page, reachShort: false }
  }
  // The ring is all there is: its answer stands, flagged by `tier`.
  return ring ? { tier: OPS_LOGS_RING, page: ring, reachShort: true } : null
}

function viewOf(entry: LogReadEntry, counters: { truncated: number }): LineView {
  const scrubbed = redactLogText(entry.message)
  const cut = scrubbed.length > OPS_LOGS_MESSAGE_CHAR_LIMIT
  if (cut) counters.truncated += 1
  const tags: { [tag: string]: string } = {}
  for (const [key, value] of Object.entries(entry.tags ?? {})) tags[key] = String(value)
  return {
    timestamp: new Date(entry.timestamp).toISOString(),
    timestampMs: entry.timestamp,
    level: entry.level,
    scope: entry.scope,
    message: cut ? `${scrubbed.slice(0, OPS_LOGS_MESSAGE_CHAR_LIMIT)}… [cut]` : scrubbed,
    tags,
  }
}

const lineOf = (e: LineView): OpsLogLine => ({
  at: e.timestamp,
  level: e.level,
  scope: e.scope ?? null,
  message: e.message,
  deviceId: e.tags['deviceId'] ?? null,
})

function emptyResult(
  collector: Collector,
  ports: OpsLogsPorts,
  window: OpsLogsResult['window'],
  tier: string,
): OpsLogsResult {
  const oldest = ports.ringOldestMs()
  return {
    tier,
    tiersTried: collector.tried,
    window,
    reach: {
      ringOldestAt: oldest === null ? null : new Date(oldest).toISOString(),
      persistedRetentionDays: collector.persistedRetentionDays,
    },
    scanned: 0,
    scannedBytes: collector.bytes,
    partial: false,
    messagesTruncated: 0,
    unavailable: collector.unavailable,
  }
}

async function readAround(
  ports: OpsLogsPorts,
  collector: Collector,
  args: OpsLogsArgs,
  around: string,
  window: OpsLogsResult['window'],
): Promise<OpsLogsResult> {
  const base = emptyResult(collector, ports, window, 'none')
  const found = await askTiers(ports, collector, args, {
    since: window.sinceMs,
    until: window.untilMs,
    limit: OPS_LOGS_AROUND_LOOKUP_LIMIT,
    text: around,
  })
  if (found === null) return { ...base, tiersTried: collector.tried, scannedBytes: collector.bytes }
  const hit = [...found.page.entries].sort((a, b) => a.timestamp - b.timestamp)[0]
  if (!hit) {
    return {
      ...base,
      tier: found.tier,
      tiersTried: collector.tried,
      scannedBytes: collector.bytes,
      context: { around, matchedAt: null, lines: [] },
    }
  }
  const hitDevice = Number(hit.tags?.['deviceId'])
  const radius = await askTiers(ports, collector, args, {
    since: hit.timestamp - OPS_LOGS_CONTEXT_RADIUS_MS,
    until: hit.timestamp + OPS_LOGS_CONTEXT_RADIUS_MS,
    limit: OPS_LOGS_FETCH_LIMIT,
    ...(args.deviceId === undefined && Number.isInteger(hitDevice) ? { deviceId: hitDevice } : {}),
  })
  const counters = { truncated: 0 }
  const n = Math.min(
    OPS_LOGS_MAX_CONTEXT_LINES,
    Math.max(1, args.contextLines ?? OPS_LOGS_DEFAULT_CONTEXT_LINES),
  )
  const ordered = (radius?.page.entries ?? [])
    .toSorted((a, b) => a.timestamp - b.timestamp)
    .map((e) => viewOf(e, counters))
  const index = ordered.findIndex(
    (e) => e.timestampMs === hit.timestamp && e.message === viewOf(hit, { truncated: 0 }).message,
  )
  const centre = index === -1 ? 0 : index
  return {
    ...base,
    tier: radius?.tier ?? found.tier,
    tiersTried: collector.tried,
    scannedBytes: collector.bytes,
    scanned: ordered.length,
    messagesTruncated: counters.truncated,
    partial:
      radius !== null &&
      (!radius.page.done ||
        radius.page.entries.length >= OPS_LOGS_FETCH_LIMIT ||
        radius.reachShort),
    context: {
      around,
      matchedAt: new Date(hit.timestamp).toISOString(),
      lines: ordered.slice(Math.max(0, centre - n), centre + n + 1).map(lineOf),
    },
  }
}

export async function readOpsLogs(
  ports: OpsLogsPorts,
  args: OpsLogsArgs,
  now: number = Date.now(),
): Promise<OpsLogsResult> {
  const windowMinutes = Math.min(
    args.windowMinutes ?? OPS_LOGS_DEFAULT_WINDOW_MINUTES,
    OPS_LOGS_MAX_WINDOW_MINUTES,
  )
  const window = { sinceMs: now - windowMinutes * 60_000, untilMs: now }
  const collector: Collector = {
    tried: [],
    unavailable: {},
    bytes: 0,
    persistedRetentionDays: null,
  }
  if (args.around !== undefined && args.around !== '') {
    return readAround(ports, collector, args, args.around, window)
  }
  const answered = await askTiers(ports, collector, args, {
    since: window.sinceMs,
    until: window.untilMs,
    limit: OPS_LOGS_FETCH_LIMIT,
    ...(args.text ? { text: args.text } : {}),
  })
  const base = emptyResult(collector, ports, window, 'none')
  if (answered === null) return { ...base, scannedBytes: collector.bytes }
  const counters = { truncated: 0 }
  const views = answered.page.entries.map((e) => viewOf(e, counters))
  const groups = groupLogEntries(views)
  return {
    ...base,
    tier: answered.tier,
    scanned: views.length,
    scannedBytes: collector.bytes,
    partial: !answered.page.done || views.length >= OPS_LOGS_FETCH_LIMIT || answered.reachShort,
    groups: groups.slice(0, OPS_LOGS_GROUP_LIMIT),
    groupsTruncated: Math.max(0, groups.length - OPS_LOGS_GROUP_LIMIT),
    messagesTruncated: counters.truncated,
  }
}
