/**
 * What a change of form leaves on the device (planning#1462): what it may do from then on, and the
 * way to give back later what could not be moved.
 */
import {
  CONTAINER_FORM_KEY,
  type DeviceForm,
  type DeviceFormStay,
  sameReference,
} from '@dominevo/types'
import { resolveChild } from './container-child.js'
import type { ContainerFoldDeps } from './container-fold-refusals.js'
import { moveBack } from './container-move-back.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { type FormLeft, type LeftReference, sameKey } from './form-change.js'

/** The form the device takes, `null` for a container. */
export type NextForm = Pick<DeviceForm, 'label'> | null

/** The things that act on a device or wait for it; the others only list it. */
const ACTING_KINDS: ReadonlySet<string> = new Set([
  'automation',
  'scheduler',
  'action',
  'composition',
  'template-instance',
  'notification-rule',
])

/** What a thing that keeps naming the device may do once the device is `next`. */
export function stayRisk(kind: string, next: NextForm): Pick<DeviceFormStay, 'risk' | 'warning'> {
  if (!ACTING_KINDS.has(kind)) return { risk: null, warning: null }
  if (next === null) {
    return {
      risk: 'may-stop',
      warning: 'it keeps naming this device, which has no control of its own: it may stop working',
    }
  }
  return {
    risk: 'other-control',
    warning: `it keeps naming this device, which becomes "${next.label}": it may act on that control instead, or stop working`,
  }
}

/** What earlier changes left on the device, as the answer about its forms shows it. */
export function leftStays(meta: PersistedDeviceMeta, next: NextForm): readonly DeviceFormStay[] {
  return (meta.formLeft ?? []).flatMap((entry) =>
    entry.references.map((ref) => ({
      ...ref,
      reason: 'cannot-move' as const,
      ...stayRisk(ref.kind, next),
    })),
  )
}

const IN_USE = 'the form the device has now took the same thing: change the form first'

export interface LeftProgress {
  readonly moved: number
  readonly stayed: readonly LeftReference[]
}

/** Try again to give each child what is its own. Runs alone on the device. */
export async function returnLeft(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  deviceId: number,
): Promise<LeftProgress> {
  const row = await pctx.metaStore.rows.get(deviceId)
  if (row === null || row.meta.formChange !== undefined) {
    return { moved: 0, stayed: (row?.meta.formLeft ?? []).flatMap((entry) => entry.references) }
  }
  let moved = 0
  const remaining: FormLeft[] = []
  for (const entry of row.meta.formLeft ?? []) {
    const child = await resolveChild(pctx, row.meta, entry.key)
    if (child === null) {
      pctx.host.ctx.logger.warn(
        'container fold: the child of what an earlier change left is gone, it stays for good',
        { tags: { deviceId }, meta: { childKey: entry.key, left: entry.references.length } },
      )
      continue
    }
    const inUse = entry.references.filter((ref) => usedByFold(row.meta, deviceId, ref))
    const result = await moveBack(deps, {
      parentId: deviceId,
      childId: child.id,
      refs: entry.references.filter((ref) => !inUse.includes(ref)),
      recordedFor: deviceId,
      settingsOf: null,
      dryRun: false,
    })
    moved += result.moves.length
    const references = [
      ...result.immovable,
      ...result.ownerless,
      ...result.unanswered,
      ...inUse.map((ref) => ({ ...ref, detail: IN_USE })),
    ]
    if (references.length > 0) remaining.push({ ...entry, references })
  }
  await pctx.metaStore.withMetaWriteLock(async () => {
    await pctx.metaStore.rows.patch(deviceId, { formLeft: remaining })
  })
  pctx.host.ctx.logger.info('container fold: tried again what earlier changes had left', {
    tags: { deviceId },
    meta: { moved, stayed: remaining.reduce((n, entry) => n + entry.references.length, 0) },
  })
  return { moved, stayed: remaining.flatMap((entry) => entry.references) }
}

/** The fold in force took a thing of the same name: moving it would take it from this form. */
function usedByFold(meta: PersistedDeviceMeta, deviceId: number, ref: LeftReference): boolean {
  const fold = meta.fold
  if (fold?.appliedAt === undefined || fold.primaryChildKey === CONTAINER_FORM_KEY) return false
  return (fold.repointed?.references ?? []).some(
    (taken) =>
      sameKey(taken, ref) ||
      sameReference(taken, fold.repointed?.childDeviceId ?? deviceId, ref, deviceId),
  )
}
