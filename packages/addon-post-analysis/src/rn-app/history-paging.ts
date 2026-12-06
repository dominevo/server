/**
 * history-paging — the pages of the History section, pure. The first page replaces what is held; "Older"
 * asks for the page behind the oldest row held (its fire time and id) and appends it; a short page ends the
 * list unless the hub says its scan was cut.
 */
import {
  appendHistory,
  HISTORY_PAGE_SIZE,
  historyHasMore,
  nextHistoryCursor,
  type NcHistoryEntry,
} from './nc-model.js'

/** The `nc.listHistory` input: the first page, or the one behind the oldest row of `held`. */
export function historyRequest(
  held: readonly NcHistoryEntry[] | undefined,
): Readonly<Record<string, unknown>> {
  const cursor = held === undefined ? undefined : nextHistoryCursor(held)
  return { limit: HISTORY_PAGE_SIZE, ...(cursor !== undefined ? cursor : {}) }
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
