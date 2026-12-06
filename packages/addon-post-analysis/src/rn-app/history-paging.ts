/**
 * history-paging — the pages of the History section, pure. The first page replaces what is held; "Older"
 * asks for the page behind the oldest row held (its fire time and id) and appends it; a short page ends the
 * list unless the hub says its scan was cut.
 */
import type { TableFilterModel, TableFilterSelection } from '@dominevo/ui-library/headless'
import {
  HISTORY_AGE_SPAN_MS,
  HISTORY_FILTER_CAMERA,
  HISTORY_FILTER_KIND,
  HISTORY_FILTER_RULE,
  HISTORY_FILTER_STATUS,
  HISTORY_FILTER_TARGET,
  HISTORY_FILTER_WHEN,
  HISTORY_KINDS,
  HISTORY_STATUSES,
} from './history-table.js'
import {
  appendHistory,
  HISTORY_PAGE_SIZE,
  historyHasMore,
  nextHistoryCursor,
  type NcHistoryEntry,
} from './nc-model.js'

/** The filter parameters of `nc.listHistory`; every one is optional and they combine as AND. */
export interface HistoryFilters {
  readonly kind?: NcHistoryEntry['recordKind']
  readonly ruleId?: string
  readonly targetId?: string
  readonly deviceId?: number
  readonly status?: NcHistoryEntry['status']
  readonly since?: number
  readonly until?: number
}

const FILTER_IDS: readonly string[] = [
  HISTORY_FILTER_KIND,
  HISTORY_FILTER_RULE,
  HISTORY_FILTER_TARGET,
  HISTORY_FILTER_CAMERA,
  HISTORY_FILTER_STATUS,
  HISTORY_FILTER_WHEN,
]

/** The one value a chip holds; a chip with none or several is not a request parameter. */
function single(selection: TableFilterSelection, id: string): string | undefined {
  const values = selection[id]
  return values !== undefined && values.length === 1 ? values[0] : undefined
}

function isKind(value: string): value is NcHistoryEntry['recordKind'] {
  return HISTORY_KINDS.some((k) => k === value)
}

function isStatus(value: string): value is NcHistoryEntry['status'] {
  return HISTORY_STATUSES.some((s) => s === value)
}

/**
 * The fire-time window the age chips ask for, as of `now`. The ranges are cumulative, so several recent
 * ones are the widest of them; "older" is the one open-below range, and it combined with a recent one
 * is unbounded: nothing to push.
 */
function windowOf(
  chosen: readonly string[] | undefined,
  now: number,
): Pick<HistoryFilters, 'since' | 'until'> {
  if (chosen === undefined || chosen.length === 0) return {}
  const older = chosen.includes('older')
  const spans: number[] = []
  for (const age of chosen) {
    if (age === 'hour' || age === 'day' || age === 'week') spans.push(HISTORY_AGE_SPAN_MS[age])
  }
  if (older) return spans.length === 0 ? { until: now - HISTORY_AGE_SPAN_MS.week } : {}
  return spans.length === 0 ? {} : { since: now - Math.max(...spans) }
}

/**
 * The chips as `nc.listHistory` parameters. A chip with exactly one value is pushed to the hub; one with
 * several is not (the hub takes one value per field), and the table narrows the held rows for it.
 */
export function historyFiltersOf(selection: TableFilterSelection, now: number): HistoryFilters {
  const kind = single(selection, HISTORY_FILTER_KIND)
  const rule = single(selection, HISTORY_FILTER_RULE)
  const target = single(selection, HISTORY_FILTER_TARGET)
  const camera = single(selection, HISTORY_FILTER_CAMERA)
  const status = single(selection, HISTORY_FILTER_STATUS)
  const deviceId = camera === undefined || camera === '' ? Number.NaN : Number(camera)
  return {
    ...(kind !== undefined && isKind(kind) ? { kind } : {}),
    ...(rule !== undefined ? { ruleId: rule } : {}),
    ...(target !== undefined ? { targetId: target } : {}),
    ...(Number.isFinite(deviceId) ? { deviceId } : {}),
    ...(status !== undefined && isStatus(status) ? { status } : {}),
    ...windowOf(selection[HISTORY_FILTER_WHEN], now),
  }
}

/** The chips a table model shows as selected, per filter id. */
export function selectionOfFilters(filters: readonly TableFilterModel[]): TableFilterSelection {
  const out: Record<string, readonly string[]> = {}
  for (const filter of filters) {
    const chosen = filter.options.filter((o) => o.selected).map((o) => o.value)
    if (chosen.length > 0) out[filter.id] = chosen
  }
  return out
}

/** What identifies a selection for reloading: the chips only, in a fixed order (not the clock). */
export function historySelectionKey(selection: TableFilterSelection): string {
  return JSON.stringify(FILTER_IDS.map((id) => [...(selection[id] ?? [])].sort()))
}

/**
 * The `nc.listHistory` input: the first page with the filters, or the page behind the oldest row of `held`
 * with the SAME filters. The cursor replaces the window's upper bound (it is always inside it).
 */
export function historyRequest(
  held: readonly NcHistoryEntry[] | undefined,
  selection: TableFilterSelection,
  now: number,
): Readonly<Record<string, unknown>> {
  const cursor = held === undefined ? undefined : nextHistoryCursor(held)
  return {
    limit: HISTORY_PAGE_SIZE,
    ...historyFiltersOf(selection, now),
    ...(cursor !== undefined ? cursor : {}),
  }
}

export interface HistoryPageState {
  readonly entries: readonly NcHistoryEntry[]
  readonly more: boolean
}

/** What is held after an answer: `held` is `undefined` for the first page (a refresh), else the pages so far. */
export function applyHistoryPage(
  held: readonly NcHistoryEntry[] | undefined,
  answer: {
    readonly entries: readonly NcHistoryEntry[]
    readonly truncated?: boolean | undefined
  },
): HistoryPageState {
  return {
    entries: held === undefined ? answer.entries : appendHistory(held, answer.entries),
    more: historyHasMore(answer.entries, answer.truncated === true),
  }
}
