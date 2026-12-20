/**
 * The action and notification-target rows of the device export table (D968).
 *
 * An action and a notifier are list entries, never devices (D954): they are
 * merged into the SAME table as extra rows, built only from the kinds the
 * exporter answered. A kinds list that was not answered is UNKNOWN, not
 * "supports nothing" (D315) — it yields devices only and no filter entry, and
 * says nothing about what the exporter cannot do.
 *
 * Pure functions, so the rules are pinned without a DOM.
 */
import {
  ExportEntityKindSchema,
  ExposedEntitySchema,
  PickableEntitiesListOutputSchema,
  type PickableEntitiesListOutput,
} from '@dominevo/types'
import { z } from 'zod'

/** The kinds this module builds rows for. A device is the table's own row. */
export type ExportEntityRowKind = 'action' | 'notifier'

export type ExportEntityRowRef =
  | { readonly kind: 'action'; readonly actionId: string }
  | { readonly kind: 'notifier'; readonly targetId: string }

export interface ExportEntityRow {
  readonly kind: ExportEntityRowKind
  /** Unique in the table and never a device id (those are numeric). */
  readonly key: string
  readonly ref: ExportEntityRowRef
  readonly name: string
  readonly exposed: boolean
}

/** The type-filter ids of the entity kinds, apart from every device type. */
export const ENTITY_FILTER_IDS: Readonly<Record<ExportEntityRowKind, string>> = {
  action: 'entity:action',
  notifier: 'entity:notifier',
}

const KindsSchema = z.array(ExportEntityKindSchema)
const ExposedSchema = z.array(ExposedEntitySchema)

/**
 * The non-device kinds the exporter answered, or null when it did not answer
 * (unknown — never an empty set).
 */
export function supportedEntityKinds(data: unknown): ReadonlySet<ExportEntityRowKind> | null {
  const parsed = KindsSchema.safeParse(data)
  if (!parsed.success) return null
  const kinds = new Set<ExportEntityRowKind>()
  for (const kind of parsed.data) {
    if (kind === 'action' || kind === 'notifier') kinds.add(kind)
  }
  return kinds
}

export interface BuildEntityRowsInput {
  readonly kinds: ReadonlySet<ExportEntityRowKind> | null
  /** The `pickable-entities.list` answer (planning#1348); unanswered is `undefined`. */
  readonly pickable: unknown
  readonly exposed: unknown
}

/** The pickable answer, or null when it did not answer or is malformed (unknown, never "none"). */
export function parsePickable(data: unknown): PickableEntitiesListOutput | null {
  const parsed = PickableEntitiesListOutputSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/**
 * The entity kinds whose list could NOT be read, so the table says so instead of showing none (D315).
 * `failed` is the query itself erroring: every asked kind is then unreadable.
 */
export function unreadableEntityKinds(input: {
  readonly kinds: ReadonlySet<ExportEntityRowKind> | null
  readonly pickable: unknown
  readonly failed: boolean
}): ReadonlySet<ExportEntityRowKind> {
  const out = new Set<ExportEntityRowKind>()
  if (input.kinds === null) return out
  if (input.failed) {
    for (const kind of input.kinds) out.add(kind)
    return out
  }
  for (const source of parsePickable(input.pickable)?.unreadable ?? []) {
    // The devices are read only to fold a phone into its notifier: unread, that fold was skipped.
    const kind = source === 'device' ? 'notifier' : source
    if ((kind === 'action' || kind === 'notifier') && input.kinds.has(kind)) out.add(kind)
  }
  return out
}

export function buildEntityRows(input: BuildEntityRowsInput): readonly ExportEntityRow[] {
  const { kinds } = input
  if (kinds === null) return []
  const exposed = ExposedSchema.safeParse(input.exposed)
  const exposedActions = new Set<string>()
  const exposedTargets = new Set<string>()
  if (exposed.success) {
    for (const row of exposed.data) {
      if (row.entity.kind === 'action') exposedActions.add(row.entity.actionId)
      else if (row.entity.kind === 'notifier') exposedTargets.add(row.entity.targetId)
    }
  }
  const rows: ExportEntityRow[] = []
  for (const entry of parsePickable(input.pickable)?.entries ?? []) {
    if (entry.kind === 'action' && kinds.has('action')) {
      rows.push({
        kind: 'action',
        key: `action:${entry.actionId}`,
        ref: { kind: 'action', actionId: entry.actionId },
        name: entry.name,
        exposed: exposedActions.has(entry.actionId),
      })
    } else if (
      entry.kind === 'device' &&
      entry.appTargetId !== undefined &&
      kinds.has('notifier')
    ) {
      // The phone is ONE notifier entity, named after its device (its own row is not a notifier row).
      rows.push({
        kind: 'notifier',
        key: `notifier:${entry.appTargetId}`,
        ref: { kind: 'notifier', targetId: entry.appTargetId },
        name: entry.name,
        exposed: exposedTargets.has(entry.appTargetId),
      })
    } else if (entry.kind === 'notifier' && kinds.has('notifier')) {
      rows.push({
        kind: 'notifier',
        key: `notifier:${entry.targetId}`,
        ref: { kind: 'notifier', targetId: entry.targetId },
        name: entry.name,
        exposed: exposedTargets.has(entry.targetId),
      })
    }
  }
  return rows
}

/** The type-filter ids to add beside the device types: one per SUPPORTED kind. */
export function entityFilterOptionIds(
  kinds: ReadonlySet<ExportEntityRowKind> | null,
): readonly string[] {
  if (kinds === null) return []
  const ids: string[] = []
  if (kinds.has('action')) ids.push(ENTITY_FILTER_IDS.action)
  if (kinds.has('notifier')) ids.push(ENTITY_FILTER_IDS.notifier)
  return ids
}
