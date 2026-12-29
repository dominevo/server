/**
 * The way back of a container fold (planning#1462): a folded device becomes a container again and
 * the child it absorbed is created again, with a new id (ids are never reused).
 *
 *  1. `planBack` reads what would happen and changes nothing: what is created, which references
 *     move, which stay and why, what the fold already lost.
 *  2. `commitBack` is the commit point: ONE write, under the meta lock, that clears the applied
 *     fold, drops the child's key from `foldedChildKeys`, returns the row to a container, stores the
 *     pick, and writes the journal (`formChange`). Before it nothing changed; after it the way back
 *     is always finished, never undone.
 *  3. `driveBack` finishes it, and is run again by every trigger until it is done: the provider
 *     reloads and creates the child, the recorded references move to it, the journal is cleared
 *     and, for a change of form, the next fold is declared in the same write.
 *
 * Each step reads what is there, so a run after a crash repeats nothing: a child that exists is not
 * created again, and a reference that moved is not found on the parent any more.
 */
import {
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  CONTAINER_FORM_KEY,
  type DeviceForm,
  type DeviceFormBack,
  type DeviceFormsDeclaration,
  type DeviceFormStay,
  DeviceType,
  errMsg,
  type RepointReferenceKey,
  sameReference,
} from '@dominevo/types'
import { childStableIdOf, emitMetaChanged, resolveChild } from './container-child.js'
import type { ContainerFoldDeps } from './container-fold-refusals.js'
import { type ImmovableReference, moveBack } from './container-move-back.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import type { BackChange } from './form-change.js'

/** After this many refusals of the same way back, what still refuses stays on the parent for good. */
export const MAX_BACK_TRIES = 3

/** The refusal of a second operation while one is under way. */
export const CHANGE_UNDER_WAY = 'a change of form is already under way on this device'

export interface BackPlan {
  readonly back: DeviceFormBack
  readonly refusals: readonly string[]
}

/** Why each reference the parent keeps is not going back. */
function staysOf(
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  used: readonly (RepointReferenceKey & { readonly label: string })[],
  moves: readonly RepointReferenceKey[],
  immovable: readonly ImmovableReference[],
): readonly DeviceFormStay[] {
  const same = (a: RepointReferenceKey, b: RepointReferenceKey): boolean =>
    sameReference(a, parent.id, b, parent.id)
  const recorded = fold.repointed
  const stays: DeviceFormStay[] = immovable.map((ref) => ({ ...ref, reason: 'cannot-move' }))
  for (const ref of used) {
    if (moves.some((m) => same(m, ref)) || stays.some((s) => same(s, ref))) continue
    const record = recorded?.references.find((r) =>
      sameReference(r, recorded.childDeviceId, ref, parent.id),
    )
    stays.push({
      kind: ref.kind,
      owner: ref.owner,
      refId: ref.refId,
      label: ref.label,
      reason: stayReason(recorded !== undefined, record),
      detail: null,
    })
  }
  // An owner that cannot describe what it holds (a setting two devices both had) is only in the record.
  for (const ref of recorded?.references ?? []) {
    if (ref.outcome !== 'merged' || used.some((u) => u.owner === ref.owner)) continue
    if (stays.some((s) => sameReference(ref, recorded?.childDeviceId ?? 0, s, parent.id))) continue
    stays.push({
      kind: ref.kind,
      owner: ref.owner,
      refId: ref.refId,
      label: ref.label,
      reason: 'merged',
      detail: null,
    })
  }
  return stays
}

function stayReason(
  hasRecord: boolean,
  record: { readonly outcome: string; readonly shared?: boolean | undefined } | undefined,
): DeviceFormStay['reason'] {
  if (!hasRecord) return 'unrecorded'
  if (record?.outcome === 'merged') return 'merged'
  if (record?.shared === true) return 'shared'
  return 'own'
}

/** What going back would do to an applied fold. Reads only. */
export async function planBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  form: DeviceForm,
): Promise<BackPlan> {
  const refusals: string[] = []
  if (parent.formChange !== undefined) refusals.push(CHANGE_UNDER_WAY)
  try {
    await pctx.host.requireDeviceProvider(parent.addonId)
  } catch (err: unknown) {
    refusals.push(`its integration is not running, so the child cannot be created: ${errMsg(err)}`)
  }
  if (!pctx.host.resolveDeviceOnline(parent.id, true)) {
    refusals.push('the device is offline, so its integration cannot create the child')
  }
  const stableId = childStableIdOf(parent, fold.primaryChildKey)
  const record = fold.repointed
  const moved =
    record === undefined
      ? null
      : await moveBack(deps, {
          parentId: parent.id,
          childId: record.childDeviceId,
          moved: record,
          dryRun: true,
          targetIdentity: { addonId: parent.addonId, stableId },
        })
  if (moved !== null) refusals.push(...moved.waiting)
  const use = await deps.usedBy(parent.id)
  for (const provider of use.providers) {
    if (provider.read !== 'failed') continue
    refusals.push(
      `owner-failed:${provider.addonId} could not say what names this device: ${provider.error ?? 'it failed'}`,
    )
  }
  const moves = moved?.moves ?? []
  return {
    back: {
      from: fold.primaryChildKey,
      creates: { key: fold.primaryChildKey, type: fold.type, label: form.label, stableId },
      moves: [...moves],
      stays: [...staysOf(parent, fold, use.references, moves, moved?.immovable ?? [])],
      recorded: record !== undefined,
      lost: [...(record?.settingsLost ?? [])],
      externalIdentityChange: moves
        .filter((ref) => ref.kind === 'export')
        .map((ref) => `${ref.owner}: ${ref.label}`),
      childDeviceId: null,
    },
    refusals,
  }
}

export interface CommitBackInput {
  /** The row the preview was made from. */
  readonly judged: PersistedDeviceMeta
  /** The form asked for: `container`, or the key that folds next. */
  readonly target: string
  /** Stored with the pick, so a provider that lists no forms keeps the ones the core derived. */
  readonly formOptions: DeviceFormsDeclaration
}

/** The commit point. `false`: the row is not the one that was judged, nothing was written. */
export async function commitBack(pctx: ProviderContext, input: CommitBackInput): Promise<boolean> {
  const { judged, target } = input
  const deviceId = judged.id
  const committed = await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(deviceId)
    const left = row?.meta.fold
    if (row === null || row === undefined || left?.appliedAt === undefined) return false
    if (
      row.meta.formChange !== undefined ||
      left.appliedAt !== judged.fold?.appliedAt ||
      left.primaryChildKey !== judged.fold.primaryChildKey ||
      row.meta.formChoice !== judged.formChoice
    ) {
      return false
    }
    const change: BackChange = { step: 'back', startedAt: Date.now(), left, target, tries: 0 }
    await pctx.metaStore.rows.patch(deviceId, {
      fold: null,
      foldedChildKeys: (row.meta.foldedChildKeys ?? []).filter(
        (key) => key !== left.primaryChildKey,
      ),
      type: DeviceType.Container,
      formChoice: target,
      formOptions: input.formOptions,
      formChange: change,
    })
    return true
  })
  if (!committed) return false
  pctx.host.ctx.logger.info(
    'container fold: going back to a container, the child is created again',
    {
      tags: { deviceId },
      meta: { childKey: judged.fold?.primaryChildKey, target },
    },
  )
  emitMetaChanged(pctx, deviceId, 'type', DeviceType.Container)
  return true
}

export type BackProgress =
  /** No way back is under way. */
  | { readonly kind: 'none' }
  | {
      readonly kind: 'pending'
      readonly childDeviceId: number | null
      readonly reasons: readonly string[]
      readonly waitsForOwner: boolean
    }
  | {
      readonly kind: 'done'
      readonly childDeviceId: number
      /** What ended up staying on the parent although it was the child's. */
      readonly immovable: readonly ImmovableReference[]
    }

/** Ask the provider to build the container again, which creates the child its key no longer hides. */
async function reloadParent(
  pctx: ProviderContext,
  parent: PersistedDeviceMeta,
  key: string,
): Promise<string | null> {
  try {
    const provider = await pctx.host.requireDeviceProvider(parent.addonId)
    // The fold removed this identity minutes ago at most: creating it again is what is wanted here.
    pctx.removalFence.lift(parent.addonId, childStableIdOf(parent, key))
    await provider.reloadDevice({ stableId: parent.stableId })
    return null
  } catch (err: unknown) {
    pctx.host.ctx.logger.warn('container fold: the container could not be reloaded', {
      tags: { deviceId: parent.id },
      meta: { addonId: parent.addonId, error: errMsg(err) },
    })
    return `the device could not be reloaded: ${errMsg(err)}`
  }
}

/** The next fold, declared by the same write that ends the way back. */
function nextFold(meta: PersistedDeviceMeta, target: string): ContainerFoldDeclaration | undefined {
  if (target === CONTAINER_FORM_KEY) return undefined
  const form = meta.formOptions?.forms.find((candidate) => candidate.key === target)
  return form === undefined ? undefined : { type: form.type, primaryChildKey: form.key }
}

async function finishBack(pctx: ProviderContext, deviceId: number, target: string): Promise<void> {
  await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(deviceId)
    if (row === null || row.meta.formChange?.step !== 'back') return
    const next = nextFold(row.meta, target)
    await pctx.metaStore.rows.patch(deviceId, {
      formChange: null,
      ...(next === undefined ? {} : { fold: next }),
    })
  })
}

/** One refusal more, counted on the row so a restart does not start over. Answers the new count. */
async function countTry(pctx: ProviderContext, deviceId: number): Promise<number> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(deviceId)
    const change = row?.meta.formChange
    if (change?.step !== 'back') return MAX_BACK_TRIES
    const tries = change.tries + 1
    await pctx.metaStore.rows.patch(deviceId, { formChange: { ...change, tries } })
    return tries
  })
}

/** Finish, or advance, the way back under way on a device. `mayReload`: the child may be asked for now. */
export async function driveBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  deviceId: number,
  mayReload: boolean,
): Promise<BackProgress> {
  const logger = pctx.host.ctx.logger
  const row = await pctx.metaStore.rows.get(deviceId)
  const change = row?.meta.formChange
  if (row === null || row === undefined || change?.step !== 'back') return { kind: 'none' }
  const key = change.left.primaryChildKey
  let child = await resolveChild(pctx, row.meta, key)
  let reloadError: string | null = null
  if (child === null && mayReload) {
    reloadError = await reloadParent(pctx, row.meta, key)
    child = await resolveChild(pctx, row.meta, key)
  }
  if (child === null) {
    return {
      kind: 'pending',
      childDeviceId: null,
      reasons: [
        reloadError ?? `its integration has not created the child "${key}" again yet`,
        'the change finishes by itself when it does',
      ],
      waitsForOwner: false,
    }
  }
  const record = change.left.repointed
  const moved =
    record === undefined
      ? { moves: [], immovable: [], waiting: [] }
      : await moveBack(deps, {
          parentId: deviceId,
          childId: child.id,
          moved: record,
          dryRun: false,
        })
  if (moved.waiting.length > 0) {
    return {
      kind: 'pending',
      childDeviceId: child.id,
      reasons: moved.waiting,
      waitsForOwner: true,
    }
  }
  if (moved.immovable.length > 0) {
    // The child may still be coming up: what refuses now is asked again, a bounded number of times.
    const tries = await countTry(pctx, deviceId)
    const reasons = moved.immovable.map(
      (ref) => `${ref.owner}: ${ref.label} (${ref.refId}) did not move: ${ref.detail}`,
    )
    if (tries < MAX_BACK_TRIES) {
      return { kind: 'pending', childDeviceId: child.id, reasons, waitsForOwner: false }
    }
    logger.warn('container fold: some references stay on the container, their owner refused them', {
      tags: { deviceId },
      meta: { childDeviceId: child.id, tries, stayed: reasons },
    })
  }
  await finishBack(pctx, deviceId, change.target)
  logger.info('container fold: the device is a container again', {
    tags: { deviceId },
    meta: { childDeviceId: child.id, childKey: key, moved: moved.moves.length },
  })
  return { kind: 'done', childDeviceId: child.id, immovable: moved.immovable }
}
