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
 *     and, for a change of form, the next fold is declared in the same write. A reference whose
 *     owner refuses it holds the change up for about a day of spaced tries (`BACK_RETRY_DELAYS_MS`),
 *     then stays on the device as `formLeft`. One the confirmed preview already named as staying
 *     holds nothing up.
 *
 * Each step reads what is there, so a run after a crash repeats nothing: a child that exists is not
 * created again, and a reference that moved is not found on the parent any more.
 */
import {
  CONTAINER_FORM_KEY,
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type ContainerFoldRepointed,
  type DeviceForm,
  type DeviceFormBack,
  type DeviceFormReason,
  type DeviceFormStay,
  type DeviceFormsDeclaration,
  DeviceType,
  errMsg,
  type RepointReferenceKey,
  sameReference,
} from '@dominevo/types'
import { type BackAttempt, nextTry } from './change-retry.js'
import { childStableIdOf, emitMetaChanged, partName, resolveChild } from './container-child.js'
import { type ContainerFoldDeps, REPOINT_REQUIRED, wordsFrom } from './container-fold-refusals.js'
import {
  isFormSetting,
  type MoveBackInput,
  type MoveBackResult,
  moveBack,
  returnable,
} from './container-move-back.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { identityChanges } from './device-repoint.js'
import { type BackChange, type LeftReference, sameKey, withLeft } from './form-change.js'
import { type NextForm, reasonOf, stayRisk } from './form-stays.js'

/** The refusal of a second operation while one is under way. */
export const CHANGE_UNDER_WAY: DeviceFormReason = { code: 'under-way' }

export interface BackPlan {
  readonly back: DeviceFormBack
  readonly refusals: readonly DeviceFormReason[]
}

/** Why each reference the parent keeps is not going back. */
function staysOf(
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  used: readonly (RepointReferenceKey & { readonly label: string })[],
  moves: readonly RepointReferenceKey[],
  immovable: readonly LeftReference[],
  next: NextForm,
): readonly DeviceFormStay[] {
  const same = (a: RepointReferenceKey, b: RepointReferenceKey): boolean =>
    sameReference(a, parent.id, b, parent.id)
  const recorded = fold.repointed
  const stays: DeviceFormStay[] = immovable.map((ref) => ({
    ...ref,
    reason: 'cannot-move',
    risk: stayRisk(ref, next, parent.addonId),
  }))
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
      reason: stayReason(recorded !== undefined && recorded.partial !== true, record),
      risk: stayRisk(ref, next, parent.addonId),
      cause: null,
    })
  }
  // An owner that cannot describe what it holds is only in the record. Not the settings of the
  // integration: those are read live (`moveBack`), and one removed since is not there to stay.
  for (const ref of recorded?.references ?? []) {
    if (isFormSetting(ref, parent.addonId)) continue
    if (ref.outcome !== 'merged' || used.some((u) => u.owner === ref.owner)) continue
    if (
      [...stays, ...moves].some((s) =>
        sameReference(ref, recorded?.childDeviceId ?? 0, s, parent.id),
      )
    ) {
      continue
    }
    stays.push({
      kind: ref.kind,
      owner: ref.owner,
      refId: ref.refId,
      label: ref.label,
      reason: 'merged',
      risk: stayRisk(ref, next, parent.addonId),
      cause: null,
    })
  }
  return stays
}

function stayReason(
  hasRecord: boolean,
  record: { readonly outcome: string; readonly shared?: boolean | undefined } | undefined,
): DeviceFormStay['reason'] {
  if (record?.outcome === 'merged') return 'merged'
  if (record?.shared === true) return 'shared'
  return hasRecord ? 'own' : 'unrecorded'
}

/** What a fold took that is the child's own, and the settings its integration keeps on the device. */
function takenBy(
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
): Pick<MoveBackInput, 'refs' | 'recordedFor' | 'settingsOf'> {
  return {
    refs: fold.repointed === undefined ? [] : returnable(fold.repointed),
    recordedFor: fold.repointed?.childDeviceId ?? parent.id,
    settingsOf: parent.addonId,
  }
}

/**
 * An owner that could not be read holds the change up, unless it is not one whose references a
 * change of form moves or strands and the fold's full record names none of its.
 */
function holdsUp(owner: string, record: ContainerFoldRepointed | undefined): boolean {
  if (REPOINT_REQUIRED.has(owner)) return true
  if (record === undefined || record.partial === true) return true
  return record.references.some((ref) => ref.owner === owner)
}

/** What going back would do to an applied fold. Reads only. */
export async function planBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  form: DeviceForm,
  next: NextForm,
): Promise<BackPlan> {
  const refusals: DeviceFormReason[] = []
  if (parent.formChange !== undefined) refusals.push(CHANGE_UNDER_WAY)
  try {
    await pctx.host.requireDeviceProvider(parent.addonId)
  } catch (err: unknown) {
    refusals.push({ code: 'integration-stopped', detail: errMsg(err) })
  }
  if (!pctx.host.resolveDeviceOnline(parent.id, true)) {
    refusals.push({ code: 'device-offline' })
  }
  const stableId = childStableIdOf(parent, fold.primaryChildKey)
  const record = fold.repointed
  const moved = await moveBack(deps, {
    ...takenBy(parent, fold),
    parentId: parent.id,
    // The child has no id yet: the one it had, or, unknown, one that only must not be the parent's.
    childId: record?.childDeviceId ?? parent.id + 1,
    dryRun: true,
    targetIdentity: { addonId: parent.addonId, stableId },
  })
  refusals.push(...moved.waiting)
  const use = await deps.usedBy(parent.id)
  const unread: string[] = []
  for (const provider of use.providers) {
    if (provider.read !== 'failed') continue
    const { addonId: owner, error } = provider
    if (holdsUp(owner, record)) {
      refusals.push({ code: 'owner-unread', owner, ...wordsFrom(error) })
      continue
    }
    // Without the error: its words may be others each time, and a confirm names what was shown.
    unread.push(owner)
    pctx.host.ctx.logger.warn('container fold: an owner could not say what names the device', {
      tags: { deviceId: parent.id },
      meta: { owner, error },
    })
  }
  const moves = moved.moves
  return {
    back: {
      from: fold.primaryChildKey,
      creates: { key: fold.primaryChildKey, type: fold.type, label: form.label, stableId },
      moves: [...moves],
      stays: [
        ...staysOf(
          parent,
          fold,
          use.references,
          moves,
          [...moved.immovable, ...moved.ownerless],
          next,
        ),
      ],
      unread,
      recorded: record !== undefined && record.partial !== true,
      lost: [...(record?.settingsLost ?? [])],
      externalIdentityChange: [...identityChanges(moves)],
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
  /** What the confirmed preview said would stay. */
  readonly stays: readonly DeviceFormStay[]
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
    const change: BackChange = {
      step: 'back',
      startedAt: Date.now(),
      left,
      target,
      ...(typeof row.meta.role === 'string' ? { role: row.meta.role } : {}),
      accepted: input.stays
        // A setting of the integration is never settled by a confirmation: the next form would take it.
        .filter((stay) => stay.reason === 'cannot-move' && !isFormSetting(stay, judged.addonId))
        .map(({ owner, kind, refId }) => ({ owner, kind, refId })),
      tries: 0,
    }
    await pctx.metaStore.rows.patch(deviceId, {
      fold: null,
      foldedChildKeys: (row.meta.foldedChildKeys ?? []).filter(
        (key) => key !== left.primaryChildKey,
      ),
      type: DeviceType.Container,
      // It was the role of the control: the next form would read it as its own.
      role: left.repointed?.ownRole ?? null,
      formChoice: target,
      formOptions: input.formOptions,
      formChange: change,
    })
    return { role: left.repointed?.ownRole ?? null }
  })
  if (committed === false) return false
  pctx.host.ctx.logger.info(
    'container fold: going back to a container, the child is created again',
    {
      tags: { deviceId },
      meta: { childKey: judged.fold?.primaryChildKey, target },
    },
  )
  emitMetaChanged(pctx, deviceId, 'type', DeviceType.Container)
  emitMetaChanged(pctx, deviceId, 'role', committed.role)
  return true
}

/**
 * Give the child created again the role the control had on the device, once: the role the operator set
 * is kept in no other place, and what guards a gate reads it. Later tries leave the child alone.
 */
async function returnRole(pctx: ProviderContext, deviceId: number, childId: number): Promise<void> {
  const role = await pctx.metaStore.withMetaWriteLock(async () => {
    const change = (await pctx.metaStore.rows.get(deviceId))?.meta.formChange
    if (change?.step !== 'back' || change.role === undefined) return null
    const { role: given, ...rest } = change
    await pctx.metaStore.rows.patch(childId, { role: given })
    await pctx.metaStore.rows.patch(deviceId, { formChange: rest })
    return given
  })
  if (role !== null) emitMetaChanged(pctx, childId, 'role', role)
}

export type BackProgress =
  /** No way back is under way. */
  | { readonly kind: 'none' }
  | {
      readonly kind: 'pending'
      readonly childDeviceId: number | null
      readonly reasons: readonly DeviceFormReason[]
      /** When what refused is asked again; `null` while the child itself is missing. */
      readonly retryAt: number | null
    }
  /** Something refused and its next try is not due: nothing was asked of anybody. */
  | { readonly kind: 'not-due'; readonly retryAt: number }
  | {
      readonly kind: 'done'
      readonly childDeviceId: number
      /** What ended up staying on the parent although it was the child's. */
      readonly stayed: readonly LeftReference[]
    }

/** Ask the provider to build the container again, which creates the child its key no longer hides. */
async function reloadParent(
  pctx: ProviderContext,
  parent: PersistedDeviceMeta,
  key: string,
): Promise<DeviceFormReason | null> {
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
    return { code: 'reload-failed', detail: errMsg(err) }
  }
}

/** The next fold, declared by the same write that ends the way back. */
function nextFold(meta: PersistedDeviceMeta, target: string): ContainerFoldDeclaration | undefined {
  if (target === CONTAINER_FORM_KEY) return undefined
  const form = meta.formOptions?.forms.find((candidate) => candidate.key === target)
  return form === undefined ? undefined : { type: form.type, primaryChildKey: form.key }
}

async function finishBack(
  pctx: ProviderContext,
  deviceId: number,
  stayed: readonly LeftReference[],
): Promise<void> {
  await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(deviceId)
    const change = row?.meta.formChange
    if (row === null || row === undefined || change?.step !== 'back') return
    const next = nextFold(row.meta, change.target)
    await pctx.metaStore.rows.patch(deviceId, {
      formChange: null,
      ...(stayed.length === 0
        ? {}
        : { formLeft: withLeft(row.meta.formLeft, change.left.primaryChildKey, stayed) }),
      ...(next === undefined ? {} : { fold: next }),
    })
  })
}

/**
 * Note a refusal on the row, so a restart neither forgets nor repeats it and the forms of the device
 * say what is waited for. Answers when to ask again, or `null` when the spaced tries are spent.
 */
async function noteRefusal(
  pctx: ProviderContext,
  deviceId: number,
  attempt: BackAttempt,
  reasons: readonly DeviceFormReason[],
): Promise<number | null> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const change = (await pctx.metaStore.rows.get(deviceId))?.meta.formChange
    if (change?.step !== 'back') return null
    const next = nextTry(Date.now(), change, attempt, reasons)
    if (next === null) return null
    await pctx.metaStore.rows.patch(deviceId, { formChange: { ...change, ...next } })
    return next.retryAt
  })
}

/**
 * What a form that was not taken still waits for, to give back what it had moved; empty when nothing.
 * It keeps no form from being picked: picking that form again ends the wait.
 */
export function undoWait(meta: PersistedDeviceMeta): readonly DeviceFormReason[] {
  const change = meta.formChange
  if (change?.step !== 'fold' || change.undo === undefined) return []
  return change.undo.waitingFor ?? [{ code: 'giving-back' }]
}

/** Why the device cannot change form now, with what the change under way waits for; empty when it can. */
export async function underWay(
  pctx: ProviderContext,
  meta: PersistedDeviceMeta,
): Promise<readonly DeviceFormReason[]> {
  const change = meta.formChange
  if (change?.step !== 'back') return []
  if ((await resolveChild(pctx, meta, change.left.primaryChildKey)) === null) {
    return [CHANGE_UNDER_WAY, { code: 'part-not-created', part: partName(meta, change.left) }]
  }
  return [CHANGE_UNDER_WAY, ...(change.waitingFor ?? [{ code: 'part-given-back' as const }])]
}

export interface DriveBackOptions {
  /** The integration may be asked to build the device again, which creates the child. */
  readonly mayReload: boolean
  readonly attempt: BackAttempt
}

/** Asked again by itself for about a day; what still refuses then stays on the device. */
const KEEPS_TRYING: DeviceFormReason = { code: 'keeps-trying' }

/** Finish, or advance, the way back under way on a device. */
export async function driveBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  deviceId: number,
  options: DriveBackOptions,
): Promise<BackProgress> {
  const logger = pctx.host.ctx.logger
  const row = await pctx.metaStore.rows.get(deviceId)
  const change = row?.meta.formChange
  if (row === null || row === undefined || change?.step !== 'back') return { kind: 'none' }
  const key = change.left.primaryChildKey
  let child = await resolveChild(pctx, row.meta, key)
  let reloadError: DeviceFormReason | null = null
  if (child === null && options.mayReload) {
    reloadError = await reloadParent(pctx, row.meta, key)
    child = await resolveChild(pctx, row.meta, key)
  }
  if (child === null) {
    return {
      kind: 'pending',
      childDeviceId: null,
      reasons: [
        ...(reloadError === null ? [] : [reloadError]),
        { code: 'part-not-created', part: partName(row.meta, change.left) },
      ],
      retryAt: null,
    }
  }
  await returnRole(pctx, deviceId, child.id)
  const { retryAt } = change
  if (options.attempt === 'register' && retryAt !== undefined) {
    return { kind: 'not-due', retryAt }
  }
  const moved = await moveBack(deps, {
    ...takenBy(row.meta, change.left),
    parentId: deviceId,
    childId: child.id,
    dryRun: false,
  })
  const refused = refusedOf(moved, change.accepted)
  if (refused.length > 0) {
    const reasons = refused.map((ref) => reasonOf('thing-stays', ref))
    const next = await noteRefusal(pctx, deviceId, options.attempt, reasons)
    if (next !== null) {
      return {
        kind: 'pending',
        childDeviceId: child.id,
        reasons: [...reasons, KEEPS_TRYING],
        retryAt: next,
      }
    }
    logger.warn('container fold: some references stay on the container, their owner refused them', {
      tags: { deviceId },
      meta: { childDeviceId: child.id, stayed: reasons },
    })
  }
  const stayed = [...moved.immovable, ...moved.ownerless, ...moved.unanswered]
  await finishBack(pctx, deviceId, stayed)
  logger.info('container fold: the device is a container again', {
    tags: { deviceId },
    meta: {
      childDeviceId: child.id,
      childKey: key,
      moved: moved.moves.length,
      stayed,
    },
  })
  return { kind: 'done', childDeviceId: child.id, stayed }
}

/** What refused and was not already known to stay. An owner that did not answer was never judged. */
function refusedOf(
  moved: MoveBackResult,
  accepted: readonly RepointReferenceKey[],
): readonly LeftReference[] {
  return [
    ...moved.immovable.filter((ref) => !accepted.some((known) => sameKey(known, ref))),
    ...moved.unanswered,
  ]
}
