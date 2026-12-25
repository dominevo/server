/**
 * history-table — the History section as a headless table: the deliveries the hub served for the person's
 * own notifiers, newest first. Pure: no React, no host module. Every filter value is read from the rows
 * (the record kind, the rule, the notifier, the camera, the delivery status); only the age buckets are
 * fixed, because a time range is not a property of one row. The filter OPTIONS are what the app knows (kinds,
 * statuses, the rules, notifiers and cameras it listed), not only what the loaded rows carry; choosing one
 * is a request parameter (`history-paging.ts`, every selected value is sent); the table narrows the held rows the same way meanwhile.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import type { NcHistoryEntry } from './nc-model.js'

export type HistoryAge = 'hour' | 'day' | 'week' | 'older'

/** The time ranges the filter offers, newest first. */
export const HISTORY_AGES: readonly HistoryAge[] = ['hour', 'day', 'week', 'older']

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** How far back each recent range reaches. */
export const HISTORY_AGE_SPAN_MS: Readonly<Record<Exclude<HistoryAge, 'older'>, number>> = {
  hour: HOUR,
  day: DAY,
  week: 7 * DAY,
}

/** The record kinds a delivery descends from, as the hub names them. */
export const HISTORY_KINDS: readonly NcHistoryEntry['recordKind'][] = [
  'object-event',
  'track-end',
  'device-event',
  'package-event',
  'system-event',
]

/** The delivery states a row can be in. */
export const HISTORY_STATUSES: readonly NcHistoryEntry['status'][] = ['pending', 'sent', 'dead']

/**
 * What the app already knows, offered as the filter options so that a filter can be chosen before (or
 * without) any row of it being loaded. An absent list falls back to the values of the loaded rows.
 */
export interface HistoryFilterOptions {
  readonly rules?: readonly string[]
  readonly targets?: readonly string[]
  readonly cameras?: readonly string[]
}

/** The narrowest range a delivery fired at `createdAt` falls in, as of `now`. */
export function historyAge(createdAt: number, now: number): HistoryAge {
  const age = now - createdAt
  if (age <= HOUR) return 'hour'
  if (age <= DAY) return 'day'
  if (age <= 7 * DAY) return 'week'
  return 'older'
}

/** Every range a delivery of this age belongs to: the ranges are cumulative ("last 24 hours" holds the last hour). */
export function agesOf(age: HistoryAge): readonly HistoryAge[] {
  const at = HISTORY_AGES.indexOf(age)
  return age === 'older' ? ['older'] : HISTORY_AGES.slice(at, 3)
}

export interface HistoryRow {
  readonly key: string
  readonly id: string
  /** What was sent, else the rule that fired. */
  readonly title: string
  readonly body: string | undefined
  readonly ruleId: string
  readonly ruleName: string
  readonly targetId: string
  readonly deviceId: number
  /** Set for an external group post: it has no camera, the group is what it belongs to. */
  readonly groupName: string | undefined
  readonly recordKind: NcHistoryEntry['recordKind']
  readonly status: NcHistoryEntry['status']
  /** The name of the rule whose notification took this one's place; the row then reads as replaced. */
  readonly replacedByRule: string | undefined
  readonly createdAt: number
  readonly error: string | undefined
  /** The first artifact the delivery carried: its still is the row's picture. */
  readonly artifactId: string | undefined
  readonly age: HistoryAge
  /** A system event's data as it was sent; an administrator's detail shows it. */
  readonly payload: string | undefined
}

/** A text the hub sent, or nothing: an empty one stands for words that were withheld. */
function words(text: string | undefined): string | undefined {
  return text === undefined || text.trim() === '' ? undefined : text
}

export function buildHistoryRows(
  entries: readonly NcHistoryEntry[],
  now: number,
): readonly HistoryRow[] {
  return entries.map((e) => ({
    key: e.id,
    id: e.id,
    title: words(e.title) ?? e.ruleName,
    body: words(e.body),
    ruleId: e.ruleId,
    ruleName: e.ruleName,
    targetId: e.targetId,
    deviceId: e.deviceId,
    groupName: e.groupPost?.groupName,
    recordKind: e.recordKind,
    status: e.status,
    replacedByRule: e.replacedBy?.ruleName,
    createdAt: e.createdAt,
    error: e.error,
    artifactId: e.artifactIds?.[0],
    age: historyAge(e.createdAt, now),
    payload: payloadJson(e),
  }))
}

export const HISTORY_FILTER_KIND = 'kind'
export const HISTORY_FILTER_RULE = 'rule'
export const HISTORY_FILTER_TARGET = 'target'
export const HISTORY_FILTER_CAMERA = 'camera'
export const HISTORY_FILTER_STATUS = 'status'
export const HISTORY_FILTER_WHEN = 'when'

export const HISTORY_DEFAULT_SORT: TableSortState = {
  columnKey: 'time',
  dir: 'desc',
}

export interface HistoryTableLabels {
  readonly title: string
  readonly time: string
  readonly rule: string
  readonly status: string
  readonly filterKind: string
  readonly filterRule: string
  readonly filterTarget: string
  readonly filterCamera: string
  readonly filterStatus: string
  readonly filterWhen: string
  readonly statusName: (status: HistoryRow['status']) => string
  readonly timeText: (createdAt: number) => string
}

/** The hub's own order: by fire time, a shared millisecond broken by the id. */
function byFireTime(a: HistoryRow, b: HistoryRow): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function buildHistoryTable(
  labels: HistoryTableLabels,
  options: HistoryFilterOptions = {},
): TableDefinition<HistoryRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: HISTORY_DEFAULT_SORT,
    searchFields: [
      { id: 'title', text: (row) => row.title },
      { id: 'body', text: (row) => row.body ?? '' },
      { id: 'rule', text: (row) => row.ruleName },
    ],
    columns: [
      {
        id: 'title',
        label: labels.title,
        mobile: 'primary',
        sortable: true,
        text: (row) => row.title,
        value: (row) => row.title.toLowerCase(),
      },
      {
        id: 'time',
        label: labels.time,
        mobile: 'detail',
        sortable: true,
        value: (row) => row.createdAt,
        compare: byFireTime,
        text: (row) => labels.timeText(row.createdAt),
      },
      {
        id: 'rule',
        label: labels.rule,
        mobile: 'detail',
        sortable: true,
        value: (row) => row.ruleName.toLowerCase(),
        text: (row) => row.ruleName,
      },
      {
        id: 'status',
        label: labels.status,
        mobile: 'keep',
        sortable: true,
        value: (row) => labels.statusName(row.status).toLowerCase(),
        text: (row) => labels.statusName(row.status),
      },
    ],
    filters: [
      {
        id: HISTORY_FILTER_KIND,
        kind: 'enum',
        label: labels.filterKind,
        values: (row) => [row.recordKind],
        options: HISTORY_KINDS,
      },
      {
        id: HISTORY_FILTER_RULE,
        kind: 'enum',
        label: labels.filterRule,
        values: (row) => [row.ruleId],
        ...(options.rules !== undefined ? { options: options.rules } : {}),
      },
      {
        id: HISTORY_FILTER_TARGET,
        kind: 'enum',
        label: labels.filterTarget,
        values: (row) => [row.targetId],
        ...(options.targets !== undefined ? { options: options.targets } : {}),
      },
      {
        id: HISTORY_FILTER_CAMERA,
        kind: 'enum',
        label: labels.filterCamera,
        values: (row) => (row.groupName !== undefined ? [] : [String(row.deviceId)]),
        ...(options.cameras !== undefined ? { options: options.cameras } : {}),
      },
      {
        id: HISTORY_FILTER_STATUS,
        kind: 'enum',
        label: labels.filterStatus,
        values: (row) => [row.status],
        options: HISTORY_STATUSES,
      },
      {
        id: HISTORY_FILTER_WHEN,
        kind: 'enum',
        label: labels.filterWhen,
        values: (row) => agesOf(row.age),
        options: HISTORY_AGES,
      },
    ],
  }
}

/** The line under a row's title: the text that was sent, on one line; the folded detail when there is none. */
export function historyRowLine(row: HistoryRow, foldDetail: string): string {
  if (row.body === undefined) return foldDetail
  const line = row.body.replace(/\s+/g, ' ').trim()
  return line === '' ? foldDetail : line
}

/** The payload of a system event as it was sent (pretty JSON); a rule delivery keeps none. */
export function payloadJson(entry: NcHistoryEntry): string | undefined {
  const data = entry.subject.systemEvent?.data
  return data === undefined ? undefined : JSON.stringify(data, null, 2)
}
