/**
 * The plain (text-only) display columns of the three tables, built in one place so the tabs and their specs
 * read the same declaration. The kit draws a column with neither `cell` nor `text` as an EMPTY cell in the
 * wide layout, so each of these carries its `text`.
 */
import type { KitColumn } from '@dominevo/viewer-kit'
import type { TableDefinition } from '@dominevo/ui-library/headless'
import { ruleColumnText, type RuleRow, type RuleTableLabels } from './rules-table.js'
import type { TargetRow } from './targets-table.js'
import type { SnoozeRow } from './snooze-table.js'
import { definitionText } from './wide-text.js'

export interface RulePlainColumns {
  readonly name: KitColumn<RuleRow>
  readonly kind: KitColumn<RuleRow>
  readonly targets: KitColumn<RuleRow>
  readonly lastFired: KitColumn<RuleRow>
}

export function rulePlainColumns(labels: RuleTableLabels, language: string): RulePlainColumns {
  return {
    name: {
      id: 'name',
      label: labels.name,
      mobile: 'primary',
      width: 'flex',
      text: (row) => ruleColumnText(labels, 'name', row),
    },
    kind: {
      id: 'kind',
      label: labels.kind,
      mobile: 'detail',
      width: 140,
      text: (row) => ruleColumnText(labels, 'kind', row),
    },
    targets: {
      id: 'targets',
      label: labels.targets,
      mobile: 'detail',
      width: 110,
      text: (row) => ruleColumnText(labels, 'targets', row),
    },
    lastFired: {
      id: 'lastFired',
      label: labels.lastFired,
      mobile: 'hidden',
      width: 110,
      text: (row) => ruleColumnText(labels, 'lastFired', row, language),
    },
  }
}

export function targetPlainColumns(
  definition: TableDefinition<TargetRow>,
  labels: { readonly name: string; readonly kind: string },
): { readonly name: KitColumn<TargetRow>; readonly kind: KitColumn<TargetRow> } {
  return {
    name: {
      id: 'name',
      label: labels.name,
      mobile: 'primary',
      width: 'flex',
      text: definitionText(definition, 'name'),
    },
    kind: {
      id: 'kind',
      label: labels.kind,
      mobile: 'detail',
      width: 180,
      text: definitionText(definition, 'kind'),
    },
  }
}

export function snoozePlainColumns(
  definition: TableDefinition<SnoozeRow>,
  labels: { readonly name: string; readonly scope: string; readonly until: string },
): {
  readonly name: KitColumn<SnoozeRow>
  readonly scope: KitColumn<SnoozeRow>
  readonly until: KitColumn<SnoozeRow>
} {
  return {
    name: {
      id: 'name',
      label: labels.name,
      mobile: 'primary',
      width: 'flex',
      text: definitionText(definition, 'name'),
    },
    scope: {
      id: 'scope',
      label: labels.scope,
      mobile: 'detail',
      width: 120,
      text: definitionText(definition, 'scope'),
    },
    until: {
      id: 'until',
      label: labels.until,
      mobile: 'detail',
      width: 160,
      text: definitionText(definition, 'until'),
    },
  }
}
