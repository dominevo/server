/**
 * The ops log read: what the hub answers to `system.readLogs` (tool `ops_logs`), and the grouping
 * rules it shares with the client's own log readers.
 *
 * Every line the hub holds was scrubbed when it was LOGGED (`redactLogEntry` in `LogManager`, before
 * the ring, a destination or a subscriber sees it), so the persisted tier holds scrubbed lines too.
 * This answer never carries `meta` and bounds every message, and the hub applies `redactLogText`
 * once more on the way out.
 */
import { z } from 'zod'
import { ReadFailureCodeSchema } from './read-failure.js'

export const OPS_LOGS_DEFAULT_WINDOW_MINUTES = 15
export const OPS_LOGS_MAX_WINDOW_MINUTES = 24 * 60
/** Rows one tier read may return. */
export const OPS_LOGS_FETCH_LIMIT = 500
export const OPS_LOGS_GROUP_LIMIT = 40
export const OPS_LOGS_DEFAULT_CONTEXT_LINES = 10
export const OPS_LOGS_MAX_CONTEXT_LINES = 50
export const OPS_LOGS_CONTEXT_RADIUS_MS = 30_000
/** The first mention is looked up in a handful of rows, not a page. */
export const OPS_LOGS_AROUND_LOOKUP_LIMIT = 20
/** A message longer than this is cut and says so: a line is bounded in bytes too. */
export const OPS_LOGS_MESSAGE_CHAR_LIMIT = 600
/** The time budget one tier read gets on the hub. */
export const OPS_LOGS_READ_BUDGET_MS = 8_000

export const OpsLogLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])
export type OpsLogLevel = z.infer<typeof OpsLogLevelSchema>

export const OpsLogsArgsSchema = z.object({
  deviceId: z.number().int().optional(),
  addonId: z.string().min(1).max(200).optional(),
  nodeId: z.string().min(1).max(200).optional(),
  level: OpsLogLevelSchema.optional(),
  windowMinutes: z.number().int().min(1).max(OPS_LOGS_MAX_WINDOW_MINUTES).optional(),
  text: z.string().max(200).optional(),
  /** Context mode: a track id or event id (or any id the lines mention). */
  around: z.string().max(200).optional(),
  /** Context mode: how many lines on each side of the first match. */
  contextLines: z.number().int().min(1).max(OPS_LOGS_MAX_CONTEXT_LINES).optional(),
})
export type OpsLogsArgs = z.infer<typeof OpsLogsArgsSchema>

export const OpsLogGroupSchema = z.object({
  count: z.number().int().positive(),
  level: z.string(),
  scope: z.string().nullable(),
  message: z.string(),
  firstAt: z.string(),
  lastAt: z.string(),
  deviceId: z.string().nullable(),
  addonId: z.string().nullable(),
  nodeId: z.string().nullable(),
})
export type OpsLogGroup = z.infer<typeof OpsLogGroupSchema>

export const OpsLogLineSchema = z.object({
  at: z.string(),
  level: z.string(),
  scope: z.string().nullable(),
  message: z.string(),
  deviceId: z.string().nullable(),
})
export type OpsLogLine = z.infer<typeof OpsLogLineSchema>

export const OpsLogsResultSchema = z.object({
  /** `ring`, `persisted:<addonId>`, or `none` when no tier answered. */
  tier: z.string(),
  tiersTried: z.array(z.string()),
  window: z.object({ sinceMs: z.number(), untilMs: z.number() }),
  /** How far back each tier reaches, so "nothing found" can be told from "not kept that long". */
  reach: z.object({
    ringOldestAt: z.string().nullable(),
    persistedRetentionDays: z.number().nullable(),
  }),
  scanned: z.number().int().nonnegative(),
  scannedBytes: z.number().int().nonnegative(),
  /** True when the page was cut by the row cap or the time budget: older lines exist. */
  partial: z.boolean(),
  groups: z.array(OpsLogGroupSchema).optional(),
  /** Groups cut by the group cap. */
  groupsTruncated: z.number().int().nonnegative().optional(),
  /** Messages cut at the byte bound. */
  messagesTruncated: z.number().int().nonnegative(),
  context: z
    .object({
      around: z.string(),
      matchedAt: z.string().nullable(),
      lines: z.array(OpsLogLineSchema),
    })
    .optional(),
  /** A tier that could not be read, by a fixed code; the original text is in the hub log. */
  unavailable: z.record(z.string(), ReadFailureCodeSchema),
})
export type OpsLogsResult = z.infer<typeof OpsLogsResultSchema>

/** The shape grouping needs from a line; a hub line or a client page entry both fit. */
export interface GroupableLogEntry {
  readonly timestamp: string
  readonly level: string
  readonly scope?: string | undefined
  readonly message: string
  readonly tags?: { readonly [tag: string]: string | undefined } | undefined
}

const SEVERITY: readonly string[] = ['error', 'warn', 'info', 'debug']
const severityRank = (level: string): number => {
  const i = SEVERITY.indexOf(level)
  return i === -1 ? SEVERITY.length : i
}

/** The message with the parts that vary per line folded, so repeats group. */
export function messageKey(message: string): string {
  return (
    message
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
      .replace(/\b[0-9a-f]{12,}\b/gi, '<id>')
      // Base-36 track and event ids: 8+ alphanumerics mixing letters and digits.
      .replace(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{8,}\b/gi, '<id>')
      .replace(/\d+/g, '#')
  )
}

export function groupLogEntries(entries: readonly GroupableLogEntry[]): OpsLogGroup[] {
  const groups = new Map<string, OpsLogGroup>()
  for (const e of entries) {
    const key = `${e.level}|${e.scope ?? ''}|${e.tags?.['deviceId'] ?? ''}|${messageKey(e.message)}`
    const prior = groups.get(key)
    if (prior) {
      groups.set(key, {
        ...prior,
        count: prior.count + 1,
        firstAt: e.timestamp < prior.firstAt ? e.timestamp : prior.firstAt,
        lastAt: e.timestamp > prior.lastAt ? e.timestamp : prior.lastAt,
      })
    } else {
      groups.set(key, {
        count: 1,
        level: e.level,
        scope: e.scope ?? null,
        message: e.message,
        firstAt: e.timestamp,
        lastAt: e.timestamp,
        deviceId: e.tags?.['deviceId'] ?? null,
        addonId: e.tags?.['addonId'] ?? null,
        nodeId: e.tags?.['nodeId'] ?? null,
      })
    }
  }
  return [...groups.values()].sort(
    (a, b) => severityRank(a.level) - severityRank(b.level) || b.count - a.count,
  )
}
