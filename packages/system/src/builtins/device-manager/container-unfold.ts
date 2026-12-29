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
import {
  type MoveBackInput,
  type MoveBackResult,
  moveBack,
  returnable,
} from './container-move-back.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { identityChanges } from './device-repoint.js'
import { type BackChange, type LeftReference, sameKey, withLeft } from './form-change.js'
import { type NextForm, stayRisk } from './form-stays.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * When a reference its owner refused is asked for again. The first ones cover an owner restarting,
 * the sum (about a day) a bridge somebody has to bring back. When they are spent it stays.
 */
export const BACK_RETRY_DELAYS_MS: readonly number[] = [
  MINUTE / 2,
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  4 * HOUR,
  8 * HOUR,
  8 * HOUR,
]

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
  immovable: readonly LeftReference[],
  next: NextForm,
): readonly DeviceFormStay[] {
  const same = (a: RepointReferenceKey, b: RepointReferenceKey): boolean =>
    sameReference(a, parent.id, b, parent.id)
  const recorded = fold.repointed
  const stays: DeviceFormStay[] = immovable.map((ref) => ({
    ...ref,
    reason: 'cannot-move',
    ...stayRisk(ref.kind, next),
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
      ...stayRisk(ref.kind, next),
      detail: null,
    })
  }
  // An owner that cannot describe what it holds (a setting two devices both had) is only in the record.
  for (const ref of recorded?.references ?? []) {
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
      ...stayRisk(ref.kind, next),
      detail: null,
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

/** What going back would do to an applied fold. Reads only. */
export async function planBack(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  form: DeviceForm,
  next: NextForm,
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
  for (const provider of use.providers) {
    if (provider.read !== 'failed') continue
    refusals.push(
      `owner-failed:${provider.addonId} could not say what names this device: ${provider.error ?? 'it failed'}`,
    )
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
      accepted: input.stays
        .filter((stay) => stay.reason === 'cannot-move')
        .map(({ owner, kind, refId }) => ({ owner, kind, refId })),
      tries: 0,
    }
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

/**
 * Why the way back is advanced. `register`: a device registered while a spaced try is set; that
 * happens many times a second while an integration starts, so it asks nobody. `now`: something
 * that says the answer may have changed (an owner became ready, the hub started, the operator
 * asked); it does not use up a spaced try. `due`: a spaced try, which does.
 */
export type BackAttempt = 'register' | 'now' | 'due'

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
 * Note a refusal on the row, so a restart neither forgets nor repeats it. Answers when to ask again,
 * or `null` when the spaced tries are spent.
 */
async function noteRefusal(
  pctx: ProviderContext,
  deviceId: number,
  attempt: BackAttempt,
): Promise<number | null> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const change = (await pctx.metaStore.rows.get(deviceId))?.meta.formChange
    if (change?.step !== 'back') return null
    const now = Date.now()
    // A try out of turn leaves the next one where it was: many of them must not put it off for ever.
    if (attempt !== 'due' && change.retryAt !== undefined && change.retryAt > now) {
      return change.retryAt
    }
    const tries = change.tries + (attempt === 'due' ? 1 : 0)
    const delay = BACK_RETRY_DELAYS_MS[tries]
    if (delay === undefined) return null
    const retryAt = now + delay
    await pctx.metaStore.rows.patch(deviceId, { formChange: { ...change, tries, retryAt } })
    return retryAt
  })
}

export interface DriveBackOptions {
  /** The integration may be asked to build the device again, which creates the child. */
  readonly mayReload: boolean
  readonly attempt: BackAttempt
}

const KEEPS_TRYING =
  'it is asked again by itself for about a day; what still refuses then stays on this device'

const wordsOf = (ref: LeftReference): string =>
  `${ref.owner}: ${ref.label} (${ref.refId}) did not move: ${ref.detail}`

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
  let reloadError: string | null = null
  if (child === null && options.mayReload) {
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
      retryAt: null,
    }
  }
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
    const next = await noteRefusal(pctx, deviceId, options.attempt)
    const reasons = refused.map(wordsOf)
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
      stayed: stayed.map(wordsOf),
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
