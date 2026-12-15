/**
 * rule-history-reads — the pure decisions behind a rule's delivery history: the answers of
 * `notificationRules.getRuleLastRuns` / `getHistory` parsed (a failed or unanswered read is an ERROR, never an
 * empty answer, D315), the state-summary row named for what it is, and the relative time of a row.
 */
import { NcHistoryEntrySchema, NcRuleLastRunsSchema } from '@dominevo/types/client'
import type { NcHistoryEntry, NcRuleLastRuns } from '@dominevo/types'

const CAP = 'notificationRules'

/** The page size of a rule's history. */
export const RULE_HISTORY_LIMIT = 50

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The answer of `getRuleLastRuns`, or a throw: never a guessed empty. */
export function parseRuleLastRuns(raw: unknown): NcRuleLastRuns {
  if (raw === null || raw === undefined) throw new Error(`${CAP}.getRuleLastRuns is not available on this hub`)
  const parsed = NcRuleLastRunsSchema.safeParse(raw)
  if (!parsed.success) throw new Error(`${CAP}.getRuleLastRuns answered an unreadable shape`)
  return parsed.data
}

export interface RuleHistoryPage {
  readonly entries: readonly NcHistoryEntry[]
  /** Rows the answer carried that this build could not read: said, never silent. */
  readonly dropped: number
}

/**
 * The rows of a `getHistory` answer, parsed PER ROW: one row carrying a kind this build does not know must not
 * cost the operator the whole list.
 */
export function parseRuleHistory(raw: unknown): RuleHistoryPage {
  if (raw === null || raw === undefined) throw new Error(`${CAP}.getHistory is not available on this hub`)
  const rows = isRecord(raw) ? raw['entries'] : undefined
  if (!Array.isArray(rows)) throw new Error(`${CAP}.getHistory answered an unreadable shape`)
  const entries: NcHistoryEntry[] = []
  for (const row of rows) {
    const parsed = NcHistoryEntrySchema.safeParse(row)
    if (parsed.success) entries.push(parsed.data)
  }
  return { entries, dropped: rows.length - entries.length }
}

/** The part of a history row that says whether it is a state summary. */
export interface HistoryRowSlice {
  readonly recordId: string
  readonly subject: {
    readonly systemEvent?: { readonly data: Readonly<Record<string, unknown>> } | undefined
  }
}

/** A state summary spans devices: the hub files it under the system device, so it is named for what it is. */
export function isStateSummaryHistoryRow(entry: HistoryRowSlice): boolean {
  return entry.subject.systemEvent?.data['stateSummary'] === true || entry.recordId.startsWith('state-summary:')
}

/** The ids of the devices a history list names (a state summary names none). */
export function historyDeviceIds(entries: readonly NcHistoryEntry[]): readonly number[] {
  return [...new Set(entries.filter((e) => !isStateSummaryHistoryRow(e)).map((e) => e.deviceId))]
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export interface RelativeTime {
  readonly key: string
  readonly count?: number
}

/**
 * "how long ago", as an i18n key: beyond a week the relative form stops meaning anything, so `null` says
 * "write the date".
 */
export function relativeTimeOf(at: number, now: number): RelativeTime | null {
  const age = now - at
  if (age < MINUTE_MS) return { key: 'v2.artifacts.time.now' }
  if (age < HOUR_MS) return { key: 'v2.artifacts.time.minutesAgo', count: Math.floor(age / MINUTE_MS) }
  if (age < DAY_MS) return { key: 'v2.artifacts.time.hoursAgo', count: Math.floor(age / HOUR_MS) }
  if (age < 7 * DAY_MS) return { key: 'v2.artifacts.time.daysAgo', count: Math.floor(age / DAY_MS) }
  return null
}
