/**
 * ccu-automations — the Automations section's ONE table: the CCU's programs and its direct links side
 * by side, told apart by a Kind filter. Pure (no React, no host module): the section hands the definition
 * to `useDataTable` and the viewer's `DataList` draws it. Also which actions a row offers, so the old
 * Programs and Links tabs' functions are pinned in one place.
 */
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import type { CcuLink, CcuProgram, ProgramKey } from '../ccu/ccu-schemas.js'
import { endpointLabel } from '../ui/link-labels.js'

export type AutomationKind = 'program' | 'link'

export type AutomationRow =
  | { readonly kind: 'program'; readonly key: string; readonly program: CcuProgram }
  | { readonly kind: 'link'; readonly key: string; readonly link: CcuLink }

export const AUTOMATION_FILTER_KIND = 'kind'
export const AUTOMATION_FILTER_STATE = 'state'
export const AUTOMATION_STATE_ON = 'on'
export const AUTOMATION_STATE_OFF = 'off'

export const AUTOMATION_DEFAULT_SORT: TableSortState = { columnKey: 'name', dir: 'asc' }

export function programKey(program: CcuProgram): string {
  return `program:${program.id}`
}

export function linkKey(link: CcuLink): string {
  return `link:${link.sender.address}>${link.receiver.address}`
}

export function buildAutomationRows(
  programs: readonly CcuProgram[],
  links: readonly CcuLink[],
): readonly AutomationRow[] {
  return [
    ...programs.map(
      (program): AutomationRow => ({ kind: 'program', key: programKey(program), program }),
    ),
    ...links.map((link): AutomationRow => ({ kind: 'link', key: linkKey(link), link })),
  ]
}

/** What a link is called: its two ends. */
export function linkTitle(link: CcuLink): string {
  return `${endpointLabel(link.sender)} → ${endpointLabel(link.receiver)}`
}

export function automationName(row: AutomationRow): string {
  return row.kind === 'program' ? row.program.name : linkTitle(row.link)
}

/** Whether the row has an on / off state (a program does; a link is either there or deleted). */
export function automationState(row: AutomationRow): 'on' | 'off' | null {
  if (row.kind === 'link') return null
  return row.program.active ? AUTOMATION_STATE_ON : AUTOMATION_STATE_OFF
}

/** What a row offers. `toggle` is the row's switch; the rest sit in its `⋯` menu and on a row tap. */
export type AutomationActionId = 'toggle' | 'run' | 'edit' | 'delete'

/**
 * The actions of a row, as the old tabs offered them: a program can be run and switched on or off, be
 * edited only when Dominevo made it (a key-event program) and be deleted unless the CCU keeps it
 * (internal); a link's profile can be edited only when it is a key-to-switch profile, and a link can
 * always be deleted.
 */
export function automationActions(row: AutomationRow): readonly AutomationActionId[] {
  if (row.kind === 'program') {
    return [
      'toggle',
      'run',
      ...(row.program.createdByDominevo ? (['edit'] as const) : []),
      ...(row.program.internal ? [] : (['delete'] as const)),
    ]
  }
  return [...(row.link.profile?.kind === 'switch' ? (['edit'] as const) : []), 'delete']
}

/** A new program needs a key channel to listen to; a new link is always possible. */
export function canCreateProgram(keys: readonly ProgramKey[]): boolean {
  return keys.length > 0
}

export interface AutomationTableLabels {
  readonly name: string
  readonly kind: string
  readonly state: string
  readonly detail: string
  readonly kindName: (kind: AutomationKind) => string
  /** The second line: a program's last run, a link's press profile. */
  readonly detailText: (row: AutomationRow) => string | null
}

function searchText(row: AutomationRow): string {
  if (row.kind === 'program') {
    return [
      row.program.name,
      ...row.program.channels.flatMap((c) => [c.address, c.channelName ?? '', c.deviceName ?? '']),
    ].join(' ')
  }
  const { link } = row
  const profile =
    link.profile === null
      ? []
      : link.profile.kind === 'switch'
        ? [link.profile.kind, link.profile.short, link.profile.long]
        : [link.profile.kind]
  return [
    link.sender.address,
    link.sender.name ?? '',
    link.sender.deviceName ?? '',
    link.sender.deviceType ?? '',
    link.receiver.address,
    link.receiver.name ?? '',
    link.receiver.deviceName ?? '',
    link.receiver.deviceType ?? '',
    link.name,
    link.description,
    ...profile,
  ].join(' ')
}

export function buildAutomationTable(
  labels: AutomationTableLabels,
): TableDefinition<AutomationRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: AUTOMATION_DEFAULT_SORT,
    searchFields: [{ id: 'text', text: (row) => searchText(row) }],
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (row) => automationName(row),
        value: (row) => automationName(row).toLowerCase(),
      },
      {
        id: 'kind',
        label: labels.kind,
        mobile: 'detail',
        sortable: true,
        text: (row) => labels.kindName(row.kind),
        value: (row) => labels.kindName(row.kind).toLowerCase(),
      },
      {
        id: 'state',
        label: labels.state,
        mobile: 'keep',
        sortable: true,
        text: () => null,
        value: (row) => (automationState(row) === AUTOMATION_STATE_ON ? 0 : 1),
      },
      {
        id: 'detail',
        label: labels.detail,
        mobile: 'detail',
        text: (row) => labels.detailText(row),
        value: (row) => (row.kind === 'program' ? (row.program.lastRunMs ?? 0) : null),
      },
    ],
    filters: [
      {
        kind: 'enum',
        id: AUTOMATION_FILTER_KIND,
        label: labels.kind,
        values: (row) => [row.kind],
      },
      {
        kind: 'enum',
        id: AUTOMATION_FILTER_STATE,
        label: labels.state,
        values: (row) => {
          const state = automationState(row)
          return state === null ? [] : [state]
        },
      },
    ],
  }
}
