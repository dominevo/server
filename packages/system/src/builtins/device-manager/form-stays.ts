/**
 * What a change of form leaves on the device (planning#1462): what it may do from then on, and the
 * way to give back later what could not be moved.
 */
import {
  CONTAINER_FORM_KEY,
  type DeviceForm,
  type DeviceFormStay,
  type DeviceRepointedReference,
  type RepointReferenceKey,
  sameReference,
} from '@dominevo/types'
import { resolveChild } from './container-child.js'
import { type ContainerFoldDeps, SETTINGS_HELD } from './container-fold-refusals.js'
import {
  ALL_SETTINGS,
  isFormSetting,
  moveBack,
  withoutGoneSettings,
} from './container-move-back.js'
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

/**
 * What a thing that keeps naming the device may do once the device is `next`. A setting of its own
 * integration names nothing: it would silently apply to the next control, so it holds that form up.
 */
export function stayRisk(
  ref: RepointReferenceKey,
  next: NextForm,
  integration: string,
): Pick<DeviceFormStay, 'risk' | 'warning'> {
  if (isFormSetting(ref, integration)) {
    if (next === null) {
      return {
        risk: 'may-stop',
        warning:
          'it was set for the form the device leaves: until it is given back, or removed from this device, the child works without it and the device takes no other form',
      }
    }
    return {
      risk: 'other-control',
      warning: `it was set for the form the device leaves and would apply to "${next.label}": that form is not taken until it is given back or removed from this device`,
    }
  }
  if (!ACTING_KINDS.has(ref.kind)) return { risk: null, warning: null }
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
      ...stayRisk(ref, next, meta.addonId),
    })),
  )
}

const IN_USE = 'the form the device has now took the same thing: change the form first'
/** Why a reference cannot go to a child that does not exist (any more). */
export const CHILD_GONE = 'its child is gone'

const REMOVING_FREES = 'removing the setting from this device frees it as well'

export interface LeftProgress {
  readonly moves: readonly DeviceRepointedReference[]
  readonly stayed: readonly LeftReference[]
}

export interface ReturnLeftOptions {
  /** Judge it and change nothing. */
  readonly dryRun?: boolean
  /** Which of what is left is tried; the rest is neither asked for nor reported. */
  readonly selects?: (key: string, ref: LeftReference) => boolean
}

/**
 * Try to give one child what is its own; what stays is answered with the reason of this try. A setting
 * that was removed from the device is neither: nothing is left of it.
 */
async function giveBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  meta: PersistedDeviceMeta,
  entry: FormLeft,
  dryRun: boolean,
): Promise<LeftProgress> {
  const references = await withoutGoneSettings(deps, meta.id, meta.addonId, entry.references)
  const removed = entry.references.filter((ref) => !references.includes(ref))
  if (removed.length > 0 && !dryRun) {
    pctx.host.ctx.logger.info('container fold: settings an earlier change left were removed', {
      tags: { deviceId: meta.id },
      meta: { childKey: entry.key, settings: removed.map((ref) => ref.refId) },
    })
  }
  if (references.length === 0) return { moves: [], stayed: [] }
  const child = await resolveChild(pctx, meta, entry.key)
  if (child === null) {
    pctx.host.ctx.logger.warn(
      'container fold: the child of what an earlier change left is gone, it stays on the device',
      {
        tags: { deviceId: meta.id },
        meta: { childKey: entry.key, left: references.length },
      },
    )
    return { moves: [], stayed: references.map((ref) => ({ ...ref, detail: CHILD_GONE })) }
  }
  const inUse = references.filter((ref) => usedByFold(meta, ref))
  const result = await moveBack(deps, {
    parentId: meta.id,
    childId: child.id,
    refs: references.filter((ref) => !inUse.includes(ref)),
    recordedFor: meta.id,
    settingsOf: null,
    dryRun,
  })
  return {
    moves: result.moves,
    stayed: [
      ...result.immovable,
      ...result.ownerless,
      ...result.unanswered,
      ...inUse.map((ref) => ({ ...ref, detail: IN_USE })),
    ],
  }
}

/** Try again to give each child what is its own. Runs alone on the device. */
export async function returnLeft(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  deviceId: number,
  options: ReturnLeftOptions = {},
): Promise<LeftProgress> {
  const { dryRun = false, selects = () => true } = options
  const row = await pctx.metaStore.rows.get(deviceId)
  const left = row?.meta.formLeft ?? []
  if (row === null || row.meta.formChange !== undefined) {
    const stayed = left.flatMap((entry) => entry.references.filter((r) => selects(entry.key, r)))
    return { moves: [], stayed }
  }
  const moves: DeviceRepointedReference[] = []
  const stayed: LeftReference[] = []
  const remaining: FormLeft[] = []
  for (const entry of left) {
    const tried = entry.references.filter((ref) => selects(entry.key, ref))
    const untried = entry.references.filter((ref) => !tried.includes(ref))
    const result: LeftProgress =
      tried.length === 0
        ? { moves: [], stayed: [] }
        : await giveBack(pctx, deps, row.meta, { ...entry, references: tried }, dryRun)
    moves.push(...result.moves)
    stayed.push(...result.stayed)
    const references = [...untried, ...result.stayed]
    if (references.length > 0) remaining.push({ ...entry, references })
  }
  if (dryRun) return { moves, stayed }
  await pctx.metaStore.withMetaWriteLock(async () => {
    await pctx.metaStore.rows.patch(deviceId, { formLeft: remaining })
  })
  pctx.host.ctx.logger.info('container fold: tried again what earlier changes had left', {
    tags: { deviceId },
    meta: { moved: moves.length, stayed: stayed.length },
  })
  return { moves, stayed }
}

export interface OtherFormSettings {
  /** Why the fold must not start; empty when nothing of another form is in its way. */
  readonly refusals: readonly string[]
  /** What leaves the device before the fold (a dry run). */
  readonly leaving: readonly RepointReferenceKey[]
}

/**
 * The settings another form left on the device, given back before the child `key` is folded. While
 * one of them stays the fold must not start: it would apply to a control it was not made for.
 */
export async function returnOtherSettings(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  meta: PersistedDeviceMeta,
  key: string,
  dryRun: boolean,
): Promise<OtherFormSettings> {
  const selects = (entryKey: string, ref: LeftReference): boolean =>
    entryKey !== key && isFormSetting(ref, meta.addonId)
  const held = (meta.formLeft ?? []).some((entry) =>
    entry.references.some((ref) => selects(entry.key, ref)),
  )
  if (!held) return { refusals: [], leaving: [] }
  const { moves, stayed } = await returnLeft(pctx, deps, meta.id, { dryRun, selects })
  return {
    refusals: stayed.map(
      (ref) =>
        `${SETTINGS_HELD}: ${ref.label} was made for another form of this device and is not given back yet: ${ref.detail}; ${REMOVING_FREES}`,
    ),
    leaving: moves,
  }
}

/** The fold in force took a thing of the same name: moving it would take it from this form. */
function usedByFold(meta: PersistedDeviceMeta, ref: LeftReference): boolean {
  const { fold, id: deviceId } = meta
  if (fold?.appliedAt === undefined || fold.primaryChildKey === CONTAINER_FORM_KEY) return false
  // Settings nobody could name cannot be told from the ones of the form in force.
  if (ref.refId === ALL_SETTINGS) return true
  return (fold.repointed?.references ?? []).some(
    (taken) =>
      sameKey(taken, ref) ||
      sameReference(taken, fold.repointed?.childDeviceId ?? deviceId, ref, deviceId),
  )
}
