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
  /** Each chip sends EVERY value it holds (any of them matches). */
  readonly kind?: readonly NcHistoryEntry['recordKind'][]
  readonly ruleId?: readonly string[]
  readonly targetId?: readonly string[]
  readonly deviceId?: readonly number[]
  readonly status?: readonly NcHistoryEntry['status'][]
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

/** The values a chip holds; none = the chip does not apply. */
function values(selection: TableFilterSelection, id: string): readonly string[] {
  return selection[id] ?? []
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

/** The chips as `nc.listHistory` parameters: every selected value of a chip, the hub takes lists. */
export function historyFiltersOf(selection: TableFilterSelection, now: number): HistoryFilters {
  const kind = values(selection, HISTORY_FILTER_KIND).filter(isKind)
  const rule = values(selection, HISTORY_FILTER_RULE)
  const target = values(selection, HISTORY_FILTER_TARGET)
  const camera = values(selection, HISTORY_FILTER_CAMERA)
    .filter((c) => c !== '')
    .map(Number)
    .filter(Number.isFinite)
  const status = values(selection, HISTORY_FILTER_STATUS).filter(isStatus)
  return {
    ...(kind.length > 0 ? { kind } : {}),
    ...(rule.length > 0 ? { ruleId: rule } : {}),
    ...(target.length > 0 ? { targetId: target } : {}),
    ...(camera.length > 0 ? { deviceId: camera } : {}),
    ...(status.length > 0 ? { status } : {}),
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
 * The `nc.listHistory` input: the first page with the filters, or the page behind `held` with the SAME
 * filters and the SAME `now` (the caller pins it per selection, so the window does not slide between pages).
 * The page behind is where the hub says to resume when its last answer was cut (`resumeUntil`: rows it
 * scanned that matched nothing), else the oldest row held. The cursor replaces the window's upper bound (it
 * is always inside it). `allUsers` (an administrator's Everyone scope) is sent only as `true`.
 */
export function historyRequest(
  held: readonly NcHistoryEntry[] | undefined,
  selection: TableFilterSelection,
  now: number,
  resumeUntil?: number,
  allUsers = false,
): Readonly<Record<string, unknown>> {
  const cursor =
    held === undefined
      ? undefined
      : resumeUntil !== undefined
        ? { until: resumeUntil }
        : nextHistoryCursor(held)
  return {
    limit: HISTORY_PAGE_SIZE,
    // Only a confirmed administrator who chose "Everyone" sends it; the hub refuses it for anyone else.
    ...(allUsers ? { allUsers: true } : {}),
    ...historyFiltersOf(selection, now),
    ...(cursor !== undefined ? cursor : {}),
  }
}

export interface HistoryPageState {
  readonly entries: readonly NcHistoryEntry[]
  readonly more: boolean
  /** The hub's scan was cut: the page says "searched the latest only", never "nothing". */
  readonly cut: boolean
  /** Where the next page resumes when the scan was cut. */
  readonly resumeUntil: number | undefined
}

/** What is held after an answer: `held` is `undefined` for the first page (a refresh), else the pages so far. */
export function applyHistoryPage(
  held: readonly NcHistoryEntry[] | undefined,
  answer: {
    readonly entries: readonly NcHistoryEntry[]
    readonly truncated?: boolean | undefined
    readonly resumeUntil?: number | undefined
  },
): HistoryPageState {
  return {
    entries: held === undefined ? answer.entries : appendHistory(held, answer.entries),
    // A cut scan with nothing to resume from and nothing held has nowhere to continue.
    more:
      historyHasMore(answer.entries, answer.truncated === true) &&
      !(
        answer.truncated === true &&
        answer.resumeUntil === undefined &&
        answer.entries.length === 0
      ),
    cut: answer.truncated === true,
    resumeUntil: answer.truncated === true ? answer.resumeUntil : undefined,
  }
}
