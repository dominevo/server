/**
 * targets-table — the Targets section as a headless table: the person's own notifiers. Pure: no React, no
 * host module. A target carries its on/off state in `enabled`. A target WITHOUT that flag has no switch (there
 * is nothing to turn off: a switch there would read as on and promise a control it does not have); for the
 * State filter it counts as always on.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import type { NcTargetInstance } from './nc-model.js'
import type { NcTestOutcome, NcTestReason } from './nc-target-writes.js'

export interface TargetRow {
  readonly key: string
  readonly id: string
  readonly name: string
  /** The notifier kind id (the filter value). */
  readonly kind: string
  /** The kind's own label, or the id while the kinds are not known. */
  readonly kindLabel: string
  /** Whether the target has an on/off state at all; only then the row shows a switch. */
  readonly switchable: boolean
  /** The state shown: the flag, or on for a target without one. */
  readonly enabled: boolean
}

export interface TargetKindLabel {
  readonly kind: string
  readonly label: string
}

export function buildTargetRows(
  instances: readonly NcTargetInstance[],
  kinds: readonly TargetKindLabel[],
): readonly TargetRow[] {
  const labels = new Map(kinds.map((k) => [k.kind, k.label]))
  return instances.map((n) => ({
    key: n.id,
    id: n.id,
    name: n.name,
    kind: n.kind,
    kindLabel: labels.get(n.kind) ?? n.kind,
    switchable: n.enabled !== undefined,
    enabled: n.enabled !== false,
  }))
}

export const TARGET_FILTER_KIND = 'kind'
export const TARGET_FILTER_STATE = 'state'

export const TARGET_DEFAULT_SORT: TableSortState = {
  columnKey: 'name',
  dir: 'asc',
}

export interface TargetTableLabels {
  readonly name: string
  readonly on: string
  readonly kind: string
  readonly filterKind: string
  readonly filterState: string
}

/** Name is the primary column; On and the actions are the kept ones. Ties fall back to the id. */
export function buildTargetTable(labels: TargetTableLabels): TableDefinition<TargetRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: TARGET_DEFAULT_SORT,
    searchFields: [
      { id: 'name', text: (row) => row.name },
      { id: 'kind', text: (row) => row.kindLabel },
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
        id: 'on',
        label: labels.on,
        mobile: 'keep',
        sortable: true,
        value: (row) => (row.enabled ? 0 : 1),
        text: () => null,
      },
      {
        id: 'kind',
        label: labels.kind,
        mobile: 'detail',
        sortable: true,
        value: (row) => row.kindLabel.toLowerCase(),
        text: (row) => row.kindLabel,
      },
    ],
    filters: [
      {
        id: TARGET_FILTER_KIND,
        kind: 'enum',
        label: labels.filterKind,
        values: (row) => [row.kind],
      },
      {
        id: TARGET_FILTER_STATE,
        kind: 'boolean',
        label: labels.filterState,
        test: (row) => row.enabled,
      },
    ],
  }
}

/** The notice a test send ends in. */
export interface TargetTestTexts {
  readonly ok: string
  readonly unavailable: string
  readonly failed: Readonly<Record<NcTestReason, string>>
}

export function testOutcomeText(outcome: NcTestOutcome, texts: TargetTestTexts): string {
  if (outcome.kind === 'ok') return texts.ok
  if (outcome.kind === 'untestable') return texts.unavailable
  return outcome.error ?? texts.failed[outcome.reason]
}
