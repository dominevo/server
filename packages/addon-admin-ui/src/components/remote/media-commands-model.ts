/**
 * The pure model of the Commands modal (planning#1340, design #1341): the roles
 * of a media player as chips with the resolution the server describes, the
 * operator's draft laid over it, the filter and search, the power style and the
 * sources grouped by kind. Nothing here renders or writes.
 *
 * A role's status reads the DRAFT first. A role the draft binds is `bound`
 * whatever the server says; a role the server resolves from an override the
 * draft has dropped is `restored` (it answers natively once saved, and only
 * the save can say whether the native driver has it).
 */
import {
  MEDIA_SOURCE_KINDS,
  type MediaCommandsDescription,
  type MediaPowerStyle,
  type MediaRoleResolutionKind,
  type MediaSourceKind,
  type RemoteSource,
} from '@dominevo/types'
import {
  type BadgeProps,
  humanRole,
  ROLE_GROUP_ORDER,
  type RoleGroup,
  roleGroup,
} from '@dominevo/ui-library'
import type { RemoteEditorConfig } from './remote-editor-config'

export type RoleStatus = 'native' | 'bound' | 'missing' | 'restored'
export const STATUS_BADGE: Readonly<Record<RoleStatus, BadgeProps['variant']>> = {
  native: 'neutral',
  bound: 'info',
  missing: 'warning',
  restored: 'neutral',
}

export type StatusFilter = 'all' | 'native' | 'bound' | 'missing'

export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'native', 'bound', 'missing']

export interface RoleRow {
  readonly role: string
  /** The server's name of the role, or the operator's name of a custom button. */
  readonly label: string
  readonly group: RoleGroup
  readonly status: RoleStatus
}

export function statusOfResolution(resolution: MediaRoleResolutionKind | undefined): RoleStatus {
  if (resolution === undefined) return 'missing'
  switch (resolution) {
    case 'override':
      return 'bound'
    case 'native':
    case 'own-method':
      return 'native'
    case 'absent':
      return 'missing'
  }
}

/**
 * Every role the player has, resolved. Unresolved roles stay in the list: that
 * is how the operator sees what the TV cannot do. A custom button the draft
 * added and the server has not seen yet is listed too, bound.
 */
export function roleRows(
  described: MediaCommandsDescription | undefined,
  draft: RemoteEditorConfig,
): readonly RoleRow[] {
  const names = new Map(draft.customButtons.map((b) => [`custom:${b.key}`, b.name]))
  const rows = new Map<string, RoleRow>()
  for (const entry of described?.roles ?? []) {
    const inDraft = Object.hasOwn(draft.bindings, entry.role)
    const status: RoleStatus = inDraft
      ? 'bound'
      : entry.resolution === 'override'
        ? 'restored'
        : statusOfResolution(entry.resolution)
    rows.set(entry.role, {
      role: entry.role,
      label: names.get(entry.role) ?? entry.label,
      group: roleGroup(entry.role),
      status,
    })
  }
  for (const role of Object.keys(draft.bindings)) {
    if (rows.has(role)) continue
    rows.set(role, {
      role,
      label: names.get(role) ?? humanRole(role),
      group: roleGroup(role),
      status: 'bound',
    })
  }
  return [...rows.values()]
}

/** `restored` counts with the native roles: it answers natively once saved. */
function filterBucket(status: RoleStatus): Exclude<StatusFilter, 'all'> {
  return status === 'restored' ? 'native' : status
}

export type StatusCounts = Readonly<Record<StatusFilter, number>>

export function statusCounts(rows: readonly RoleRow[]): StatusCounts {
  const counts = { all: rows.length, native: 0, bound: 0, missing: 0 }
  for (const row of rows) counts[filterBucket(row.status)] += 1
  return counts
}

/** The rows a filter and a search leave. The search matches the name and the role id, case-blind. */
export function filterRoleRows(
  rows: readonly RoleRow[],
  filter: StatusFilter,
  query: string,
): readonly RoleRow[] {
  const needle = query.trim().toLowerCase()
  return rows.filter(
    (row) =>
      (filter === 'all' || filterBucket(row.status) === filter) &&
      (needle === '' ||
        row.label.toLowerCase().includes(needle) ||
        row.role.toLowerCase().includes(needle)),
  )
}

export interface RoleGroupRows {
  readonly group: RoleGroup
  readonly rows: readonly RoleRow[]
}

/** The rows in the vocabulary's group order; a group with no row is left out. */
export function groupRoleRows(rows: readonly RoleRow[]): readonly RoleGroupRows[] {
  return ROLE_GROUP_ORDER.map((group) => ({
    group,
    rows: rows.filter((row) => row.group === group),
  })).filter((entry) => entry.rows.length > 0)
}

export const POWER_STYLES: readonly MediaPowerStyle[] = ['auto', 'discrete', 'toggle']

export function setPowerStyle(
  config: RemoteEditorConfig,
  power: MediaPowerStyle,
): RemoteEditorConfig {
  return config.power === power ? config : { ...config, power }
}

export interface SourceKindGroup {
  readonly kind: MediaSourceKind
  readonly sources: readonly RemoteSource[]
}

/** The declared sources by kind, in kind order and in declaration order; an empty kind is left out. */
export function sourcesByKind(sources: readonly RemoteSource[]): readonly SourceKindGroup[] {
  return MEDIA_SOURCE_KINDS.map((kind) => ({
    kind,
    sources: sources.filter((source) => source.kind === kind),
  })).filter((entry) => entry.sources.length > 0)
}
