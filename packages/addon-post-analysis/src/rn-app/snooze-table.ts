/**
 * snooze-table — the Snooze section as a headless table: the windows that silence notifications, the live
 * ones first and the five most recent closed ones after them. Pure: no React, no host module. Opening a
 * window stays the composer's job (`nc-model`); this is the list and what a row offers.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import { isSnoozeActive, sortSnoozes, type NcSnooze, type NcSnoozeScope } from './nc-model.js'

/** How many closed windows stay listed behind the live ones. */
export const RECENT_SNOOZE_COUNT = 5

export interface SnoozeRow {
  readonly key: string
  readonly id: string
  /** What it silences: the rule's or camera's name, else the scope's own wording (resolved by the caller). */
  readonly name: string
  readonly scope: NcSnoozeScope
  readonly startedAt: number
  readonly expiresAt: number
  readonly active: boolean
  readonly global: boolean
  readonly classes: readonly string[]
}

/** Every live window, then the most recent closed ones; `nameOf` resolves a window's rule or camera. */
export function buildSnoozeRows(
  snoozes: readonly NcSnooze[],
  now: number,
  nameOf: (snooze: NcSnooze) => string,
): readonly SnoozeRow[] {
  const sorted = sortSnoozes(snoozes, now)
  const live = sorted.filter((s) => isSnoozeActive(s, now))
  const recent = sorted.filter((s) => !isSnoozeActive(s, now)).slice(0, RECENT_SNOOZE_COUNT)
  return [...live, ...recent].map((s) => ({
    key: s.id,
    id: s.id,
    name: nameOf(s),
    scope: s.scope,
    startedAt: s.startedAt,
    expiresAt: s.expiresAt,
    active: isSnoozeActive(s, now),
    global: s.global,
    classes: s.classes ?? [],
  }))
}

export const SNOOZE_FILTER_SCOPE = 'scope'
export const SNOOZE_FILTER_STATE = 'state'

/** Live first, then the most recently opened; a shared start is broken by the id. */
export const SNOOZE_DEFAULT_SORT: TableSortState = {
  columnKey: 'state',
  dir: 'asc',
}

export interface SnoozeTableLabels {
  readonly name: string
  readonly scope: string
  readonly until: string
  readonly state: string
  readonly filterScope: string
  readonly filterState: string
  readonly scopeName: (scope: NcSnoozeScope) => string
  /** "Ends in 20 min" / "ended". */
  readonly untilText: (row: SnoozeRow) => string
}

function byLiveThenRecent(a: SnoozeRow, b: SnoozeRow): number {
  if (a.active !== b.active) return a.active ? -1 : 1
  if (a.startedAt !== b.startedAt) return b.startedAt - a.startedAt
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function buildSnoozeTable(labels: SnoozeTableLabels): TableDefinition<SnoozeRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: SNOOZE_DEFAULT_SORT,
    searchFields: [
      { id: 'name', text: (row) => row.name },
      { id: 'scope', text: (row) => labels.scopeName(row.scope) },
    ],
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (row) => row.name,
        value: (row) => row.name.toLowerCase(),
      },
      {
        id: 'scope',
        label: labels.scope,
        mobile: 'detail',
        sortable: true,
        value: (row) => labels.scopeName(row.scope).toLowerCase(),
        text: (row) => labels.scopeName(row.scope),
      },
      {
        id: 'until',
        label: labels.until,
        mobile: 'detail',
        sortable: true,
        value: (row) => row.expiresAt,
        text: (row) => labels.untilText(row),
      },
      {
        id: 'state',
        label: labels.state,
        mobile: 'hidden',
        sortable: true,
        value: (row) => (row.active ? 0 : 1),
        compare: byLiveThenRecent,
        text: () => null,
      },
    ],
    filters: [
      {
        id: SNOOZE_FILTER_SCOPE,
        kind: 'enum',
        label: labels.filterScope,
        values: (row) => [row.scope],
        options: ['all', 'rule', 'device'],
      },
      {
        id: SNOOZE_FILTER_STATE,
        kind: 'boolean',
        label: labels.filterState,
        test: (row) => row.active,
      },
    ],
  }
}
