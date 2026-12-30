/** The child a container absorbs or gets back, and the device-meta event of a change made to its parent. */
import { randomUUID } from 'node:crypto'
import { type ContainerFoldRecord, EventCategory } from '@dominevo/types'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'

export interface ChildRow {
  readonly id: number
  readonly meta: PersistedDeviceMeta
}

/** The accessory convention (`childLayout`): a child is `${parent.stableId}-${childKey}`. */
export function childStableIdOf(
  parent: Pick<PersistedDeviceMeta, 'stableId'>,
  key: string,
): string {
  return `${parent.stableId}-${key}`
}

/** A type in words, for a form nobody named. */
export function typeWords(type: string): string {
  const words = type.replaceAll('-', ' ')
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** What the operator calls the part a fold is about: the label of its form. */
export function partName(
  parent: Pick<PersistedDeviceMeta, 'formOptions'>,
  fold: Pick<ContainerFoldRecord, 'primaryChildKey' | 'type'>,
): string {
  const form = parent.formOptions?.forms.find((f) => f.key === fold.primaryChildKey)
  return form?.label ?? typeWords(fold.type)
}

/** The child of that key, soft-linked to the parent; `null` when there is none. */
export async function resolveChild(
  pctx: ProviderContext,
  parent: PersistedDeviceMeta,
  key: string,
): Promise<ChildRow | null> {
  const ids = await pctx.metaStore.directChildIds(parent.id)
  if (ids.length === 0) return null
  const rows = await pctx.metaStore.rows.getMany([...ids])
  const stableId = childStableIdOf(parent, key)
  for (const id of ids) {
    const row = rows.get(id)
    if (row === undefined) continue
    if (row.meta.stableId === stableId && row.meta.linkDeviceId === parent.id) {
      return { id, meta: row.meta }
    }
  }
  return null
}

/** Say that a field of a device changed, the way its setter does: an open page reads it again. */
export function emitMetaChanged(
  pctx: ProviderContext,
  deviceId: number,
  field: string,
  value: unknown,
): void {
  pctx.host.ctx.eventBus.emit({
    id: randomUUID(),
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceMetaChanged,
    data: { deviceId, field, value },
  })
}
