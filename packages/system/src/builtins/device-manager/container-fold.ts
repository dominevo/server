/**
 * Folding a container into the device it wraps (planning#1204).
 *
 * A provider declares that its container can become one device (a Matter node
 * exposing one lock endpoint is one lock). Device-manager applies the declaration
 * by itself (`fold-autopilot.ts`): a register of the parent or of its child, and
 * a boot pass, run it. A clean dry run is applied; one that is not clean applies
 * nothing, warns once per changed set of blockers, and is retried by the next
 * register. Every step can be run again: a crash anywhere leaves a state the next
 * run reads and resumes from.
 *
 *  1. Read the parent and its declaration; resolve the child it absorbs.
 *  2. Dry-run the re-point of the child's references (the C1 helper).
 *     A child that has children of its own is refused first (`part-has-parts`):
 *     removing it would cascade to them and nothing re-points them.
 *  3. Refuse when a required owner could not answer, or a reference cannot be
 *     re-pointed.
 *  4. Write the journal (`formChange`: which references are about to move), then re-point for
 *     real, BEFORE the child goes: its removal hooks delete the automations that target it and
 *     the exports that carry it. A fold withdrawn after this gives the references back.
 *  5. Under the meta write lock, stamp `appliedAt`, record what moved, clear the journal and
 *     add the child's key to `foldedChildKeys` on the parent. That durable list, not the tombstone (a
 *     5-minute in-memory fence), is what keeps a provider restart from spawning
 *     the child again.
 *  6. Remove the child through the normal removal (live teardown, tombstone, hooks).
 *  7. Reload the parent so the provider builds the declared type, and report
 *     whether the type changed. An older provider that did not build it is
 *     `reload-pending`: the fold is applied, the type follows its update.
 */
import {
  CONTAINER_FORM_KEY,
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type ContainerFoldRepointed,
  type ContainerFoldRepointedReference,
  type ContainerFoldReport,
  type DeviceFormReason,
  type DeviceRepointedReference,
  type DeviceRepointReport,
  type DeviceUse,
  errMsg,
  type RepointReferenceKey,
  refIdFor,
  sameReference,
} from '@dominevo/types'
import { type BackAttempt, nextTry } from './change-retry.js'
import { type ChildRow, emitMetaChanged, partName, resolveChild } from './container-child.js'
import { type ContainerFoldDeps, refusalsOf } from './container-fold-refusals.js'
import { lostWithChild } from './container-fold-lost.js'
import { moveBack, returnable, unreadUse } from './container-move-back.js'
import { CHANGE_UNDER_WAY } from './container-unfold.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { remove } from './device-queries.js'
import { type FormLeft, type LeftReference, withLeft } from './form-change.js'
import { CHILD_GONE, returnOtherSettings } from './form-stays.js'

export interface ContainerFoldInput {
  readonly deviceId: number
  readonly dryRun: boolean
  /** Judge THIS declaration instead of the stored one (a form the operator is trying: planning#1459). Never with `dryRun: false`. */
  readonly foldOverride?: ContainerFoldDeclaration
  /** With `foldOverride`: references that leave the parent before this fold (a change from another form). */
  readonly leaving?: readonly RepointReferenceKey[]
}

function report(
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord | undefined,
  rest: Partial<ContainerFoldReport> & Pick<ContainerFoldReport, 'status'>,
): ContainerFoldReport {
  return {
    deviceId: parent.id,
    childDeviceId: null,
    declaredType: fold?.type ?? null,
    typeMatches: null,
    refusals: [],
    repoint: null,
    ...rest,
  }
}

/** The references a report moves, as the fold records them. */
function recordedReferences(
  references: readonly DeviceRepointedReference[],
  childId: number,
  parentId: number,
  parentUse: DeviceUse,
): readonly ContainerFoldRepointedReference[] {
  return references
    .filter((ref) => ref.outcome !== 'cannot-repoint')
    .map((ref) => {
      const shared = parentUse.references.some((used) =>
        sameReference(ref, childId, used, parentId),
      )
      return {
        owner: ref.owner,
        refId: ref.refId,
        kind: ref.kind,
        label: ref.label,
        outcome: ref.outcome === 'would-repoint' ? 'repointed' : ref.outcome,
        ...(shared ? { shared: true } : {}),
      }
    })
}

/** `first`, then what `then` adds: an entry already recorded is never replaced by a later reading of it. */
function unionReferences(
  first: readonly ContainerFoldRepointedReference[],
  then: readonly ContainerFoldRepointedReference[],
): readonly ContainerFoldRepointedReference[] {
  const added = then.filter(
    (ref) =>
      !first.some((f) => f.owner === ref.owner && f.kind === ref.kind && f.refId === ref.refId),
  )
  return [...first, ...added]
}

/** What an EARLIER, interrupted run of this same fold said it was moving. */
function carriedFrom(
  meta: PersistedDeviceMeta,
  key: string,
  childId: number,
): readonly ContainerFoldRepointedReference[] {
  const change = meta.formChange
  if (change?.step !== 'fold' || change.key !== key) return []
  return change.moved.childDeviceId === childId ? change.moved.references : []
}

/**
 * Write the journal BEFORE the first reference moves (planning#1462): a run killed after the
 * re-point is resumed with nothing left on the child, and this is what it then records. Answers the
 * entries of an earlier run, or `withdrawn` when the pick changed since the judging.
 */
async function beginFold(
  pctx: ProviderContext,
  parentId: number,
  key: string,
  child: ChildRow,
  planned: ContainerFoldRepointed,
): Promise<readonly ContainerFoldRepointedReference[] | 'withdrawn'> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(parentId)
    if (row === null || row.meta.fold === undefined || disagreesWithChoice(row.meta))
      return 'withdrawn'
    const carried = carriedFrom(row.meta, key, child.id)
    const references = unionReferences(carried, planned.references)
    if (references.length > carried.length) {
      await pctx.metaStore.rows.patch(parentId, {
        formChange: {
          step: 'fold',
          startedAt: Date.now(),
          key,
          moved: { ...planned, references },
        },
      })
    }
    return carried
  })
}

export interface UndoneFold {
  /** Owners that could not answer: nothing is settled yet, ask again. Empty when it is. */
  readonly waiting: readonly DeviceFormReason[]
  /** When they are asked again; `null` when nothing is waited for. */
  readonly retryAt: number | null
  /** What could not be given back: its owner refused it, or its child is gone. */
  readonly stayed: readonly LeftReference[]
}

const UNDONE: UndoneFold = { waiting: [], retryAt: null, stayed: [] }

/**
 * Give back what an interrupted or withdrawn fold moved, when the row no longer asks for that fold
 * (planning#1462): the child was kept, so its references return to it. What its owner refuses to
 * give back is kept on the row (`formLeft`), to be tried again when the form is picked again. An
 * owner that cannot answer is asked at the spaced tries of a way back, and no longer than those.
 */
export async function undoWithdrawnFold(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  parentId: number,
  attempt: BackAttempt,
): Promise<UndoneFold> {
  const logger = pctx.host.ctx.logger
  const row = await pctx.metaStore.rows.get(parentId)
  const change = row?.meta.formChange
  if (row === null || row === undefined || change?.step !== 'fold') return UNDONE
  const fold = row.meta.fold
  const stillWanted = fold?.primaryChildKey === change.key && !disagreesWithChoice(row.meta)
  if (stillWanted) {
    if (change.undo !== undefined) await forgetUndo(pctx, parentId, change.key)
    return UNDONE
  }
  if (attempt === 'register' && change.undo?.retryAt !== undefined) {
    return { waiting: change.undo.waitingFor ?? [], retryAt: change.undo.retryAt, stayed: [] }
  }
  let stayed: readonly LeftReference[]
  const child = await resolveChild(pctx, row.meta, change.key)
  if (child !== null) {
    const result = await moveBack(deps, {
      parentId,
      childId: child.id,
      refs: returnable(change.moved),
      recordedFor: change.moved.childDeviceId,
      settingsOf: null,
      dryRun: false,
    })
    if (result.waiting.length > 0) {
      const retryAt = await noteUndoRefusal(pctx, parentId, change.key, attempt, result.waiting)
      if (retryAt !== null) return { waiting: result.waiting, retryAt, stayed: [] }
    }
    stayed = [...result.immovable, ...result.ownerless, ...result.unanswered]
    logger.warn('container fold: withdrawn after its re-point, its references were given back', {
      tags: { deviceId: parentId },
      meta: {
        childDeviceId: child.id,
        movedBack: result.moves.length,
        stayed,
      },
    })
  } else {
    const { childDeviceId } = change.moved
    stayed = returnable(change.moved).map(({ owner, kind, refId, label }) => ({
      owner,
      kind,
      refId: refIdFor(refId, childDeviceId, parentId),
      label,
      cause: CHILD_GONE,
    }))
    logger.warn('container fold: withdrawn, but the child is gone: its references stay here', {
      tags: { deviceId: parentId },
      meta: { childKey: change.key, stayed: stayed.map((ref) => `${ref.owner}: ${ref.refId}`) },
    })
  }
  await pctx.metaStore.withMetaWriteLock(async () => {
    const now = await pctx.metaStore.rows.get(parentId)
    if (now?.meta.formChange?.step !== 'fold' || now.meta.formChange.key !== change.key) return
    await pctx.metaStore.rows.patch(parentId, {
      formChange: null,
      ...(stayed.length === 0 ? {} : { formLeft: withLeft(now.meta.formLeft, change.key, stayed) }),
    })
  })
  return { waiting: [], retryAt: null, stayed }
}

/** The form was picked again while its references were being given back: the fold goes on instead. */
async function forgetUndo(pctx: ProviderContext, parentId: number, key: string): Promise<void> {
  await pctx.metaStore.withMetaWriteLock(async () => {
    const change = (await pctx.metaStore.rows.get(parentId))?.meta.formChange
    if (change?.step !== 'fold' || change.key !== key) return
    const { undo: _undo, ...rest } = change
    await pctx.metaStore.rows.patch(parentId, { formChange: rest })
  })
}

/** Note on the row that owners could not answer. When to ask them again, or `null`: no more. */
async function noteUndoRefusal(
  pctx: ProviderContext,
  parentId: number,
  key: string,
  attempt: BackAttempt,
  waiting: readonly DeviceFormReason[],
): Promise<number | null> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const change = (await pctx.metaStore.rows.get(parentId))?.meta.formChange
    if (change?.step !== 'fold' || change.key !== key) return null
    const undo = nextTry(Date.now(), change.undo ?? { tries: 0 }, attempt, waiting)
    if (undo === null) return null
    await pctx.metaStore.rows.patch(parentId, { formChange: { ...change, undo } })
    return undo.retryAt
  })
}

/** What an earlier change could not give this child: it is folded again, so the fold holds it now. */
function leftOf(
  left: readonly FormLeft[] | undefined,
  key: string,
): readonly ContainerFoldRepointedReference[] {
  return (left ?? [])
    .filter((entry) => entry.key === key)
    .flatMap((entry) => entry.references)
    .map(({ owner, kind, refId, label }) => ({ owner, kind, refId, label, outcome: 'repointed' }))
}

/** Stamp the fold: the commit point. Clears the journal in the same write. */
async function recordFold(
  pctx: ProviderContext,
  parentId: number,
  childKey: string,
  repointed: ContainerFoldRepointed,
): Promise<ContainerFoldRecord | 'withdrawn'> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(parentId)
    const fold = row?.meta.fold
    // The stamp is the commit point: it is decided on the row as it is NOW, under the lock.
    if (row === null || row === undefined || fold === undefined || disagreesWithChoice(row.meta))
      return 'withdrawn'
    const keys = row.meta.foldedChildKeys ?? []
    // Applied without a record: what THIS run moved is not all that was ever moved.
    const partial =
      fold.repointed?.partial === true ||
      (fold.appliedAt !== undefined && fold.repointed === undefined)
    const next: ContainerFoldRecord = {
      ...fold,
      appliedAt: fold.appliedAt ?? Date.now(),
      // A resumed run of a stamped fold adds what it moved, and never replaces what was recorded.
      repointed: {
        ...repointed,
        references: unionReferences(
          unionReferences(fold.repointed?.references ?? [], repointed.references),
          leftOf(row.meta.formLeft, childKey),
        ),
        settingsLost: [...(fold.repointed ?? repointed).settingsLost],
        // Read before the role of the child is carried; a resumed run keeps what the first one read.
        ownRole:
          fold.appliedAt === undefined
            ? (row.meta.role ?? null)
            : (fold.repointed?.ownRole ?? null),
        ...(partial ? { partial: true } : {}),
      },
    }
    await pctx.metaStore.rows.patch(parentId, {
      fold: next,
      foldedChildKeys: keys.includes(childKey) ? [...keys] : [...keys, childKey],
      formChange: null,
      ...(row.meta.formLeft === undefined
        ? {}
        : { formLeft: row.meta.formLeft.filter((entry) => entry.key !== childKey) }),
    })
    return next
  })
}

/**
 * An unapplied fold the operator's choice of form does not allow (planning#1459): the container
 * form allows none, a listed key allows only its own, no choice allows what the provider declared.
 * Whatever wrote it (a register built before the pick, an older provider), it is never applied.
 */
function disagreesWithChoice(meta: PersistedDeviceMeta): boolean {
  const fold = meta.fold
  const choice = meta.formChoice
  if (fold === undefined || fold.appliedAt !== undefined) return false
  if (choice === undefined || choice === null) return false
  return choice === CONTAINER_FORM_KEY || fold.primaryChildKey !== choice
}

/**
 * Stop a run whose stored fold is gone or the choice does not allow, under the lock: the declaration
 * is re-read on the row as it is now, not on the copy the run started with. A disagreeing fold is
 * dropped; true when the run must not go on.
 */
async function dropDisagreeingFold(
  pctx: ProviderContext,
  parentId: number,
  stage: string,
): Promise<boolean> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(parentId)
    if (row === null || row === undefined) return true
    const stored = row.meta.fold
    const disagrees = disagreesWithChoice(row.meta)
    if (stored !== undefined && !disagrees) return false
    if (disagrees) await pctx.metaStore.rows.patch(parentId, { fold: null })
    pctx.host.ctx.logger.warn(
      "container fold: the stored fold was withdrawn or disagrees with the operator's choice of form, nothing is applied",
      {
        tags: { deviceId: parentId },
        meta: { stage, choice: row.meta.formChoice ?? null, fold: stored?.primaryChildKey ?? null },
      },
    )
    return true
  })
}

/** The operator's choice of form changed while the fold was being applied: nothing was applied. */
const CHOICE_OVERTOOK: DeviceFormReason = { code: 'choice-changed' }

/**
 * What the operator set on the child that the parent has no answer for: the
 * room (with its area), the name they typed, the icon they chose and the tile
 * choice (the main value and controls). Fills what
 * is EMPTY on the parent only — whatever the operator set on the parent wins. The role is the
 * exception: the device IS the part from now on, so it has the role the part has at this moment
 * (none included), and the record keeps the one the container had (`ownRole`).
 * Idempotent, so a resumed run writes nothing twice. The child's history,
 * per-device settings and tags are not carried (the settings are listed as lost
 * by the re-point).
 */
const CARRIED_FIELDS = ['location', 'areaId', 'name', 'display', 'tileChoice', 'role'] as const

async function carryChildIdentity(
  pctx: ProviderContext,
  parentId: number,
  childId: number,
): Promise<void> {
  const carried = await pctx.metaStore.withMetaWriteLock(async () => {
    const rows = await pctx.metaStore.rows.getMany([parentId, childId])
    const parent = rows.get(parentId)?.meta
    const child = rows.get(childId)?.meta
    if (parent === undefined || child === undefined) return {}
    const patch: Partial<PersistedDeviceMeta> = {}
    const parentHasRoom =
      (parent.locationId !== undefined && parent.locationId !== null) ||
      (parent.location !== null && parent.location !== '')
    const childHasRoom =
      (child.locationId !== undefined && child.locationId !== null) ||
      (child.location !== null && child.location !== '')
    if (!parentHasRoom && childHasRoom) {
      patch.location = child.location
      if (child.locationId !== undefined) patch.locationId = child.locationId
    }
    if ((parent.areaId === undefined || parent.areaId === null) && child.areaId)
      patch.areaId = child.areaId
    if (child.userNamed === true && parent.userNamed !== true) {
      patch.name = child.name
      patch.userNamed = true
    }
    if (parent.display?.icon === undefined && child.display?.icon !== undefined)
      patch.display = { ...parent.display, icon: child.display.icon }
    // The tile choice made on the child it stood in for (planning#1420), the same way as the icon.
    if (parent.tileChoice === undefined && child.tileChoice !== undefined)
      patch.tileChoice = child.tileChoice
    if ((parent.role ?? null) !== (child.role ?? null)) patch.role = child.role ?? null
    if (Object.keys(patch).length > 0) await pctx.metaStore.rows.patch(parentId, patch)
    return patch
  })
  // Said the way each setter says it, so a page that is open on the parent reads it again.
  for (const field of CARRIED_FIELDS) {
    if (carried[field] !== undefined) emitMetaChanged(pctx, parentId, field, carried[field])
  }
}

/** Reload the parent at its provider and say whether it now carries the declared type. */
async function reloadAndCheck(
  pctx: ProviderContext,
  parent: PersistedDeviceMeta,
  fold: ContainerFoldRecord,
  childDeviceId: number | null,
  repoint: DeviceRepointReport | null,
): Promise<ContainerFoldReport> {
  const logger = pctx.host.ctx.logger
  const refusals: DeviceFormReason[] = []
  try {
    const provider = await pctx.host.requireDeviceProvider(parent.addonId)
    await provider.reloadDevice({ stableId: parent.stableId })
  } catch (err: unknown) {
    logger.error('container fold: the parent could not be reloaded', {
      tags: { deviceId: parent.id },
      meta: { addonId: parent.addonId, error: errMsg(err) },
    })
    refusals.push({ code: 'reload-failed', detail: errMsg(err) })
  }
  const after = await pctx.metaStore.rows.get(parent.id)
  const typeMatches = after?.meta.type === fold.type
  if (!typeMatches) {
    logger.warn('container fold: applied, but the provider did not build the declared type', {
      tags: { deviceId: parent.id },
      meta: { declared: fold.type, found: after?.meta.type ?? null },
    })
  }
  return report(parent, fold, {
    status: typeMatches ? 'applied' : 'reload-pending',
    childDeviceId,
    typeMatches,
    refusals,
    repoint,
  })
}

/** One run of the fold for `input.deviceId`, logging nothing about a refusal: the caller decides what is worth saying. */
export async function runContainerFold(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  input: ContainerFoldInput,
): Promise<ContainerFoldReport> {
  const logger = pctx.host.ctx.logger
  const row = await pctx.metaStore.rows.get(input.deviceId)
  if (row === null || row === undefined)
    throw new Error(`container fold: no device ${input.deviceId}`)
  const parent = row.meta
  const fold: ContainerFoldRecord | undefined = input.foldOverride ?? parent.fold
  if (fold === undefined) {
    return report(parent, undefined, {
      status: 'refused',
      refusals: [{ code: 'no-forms' }],
    })
  }
  const writes = !input.dryRun && input.foldOverride === undefined
  if (writes) {
    const standing =
      parent.formChange?.step === 'back'
        ? [CHANGE_UNDER_WAY]
        : (await undoWithdrawnFold(pctx, deps, parent.id, 'now')).waiting
    if (standing.length > 0) {
      return report(parent, fold, { status: 'refused', refusals: [...standing] })
    }
  }
  if (writes && (await dropDisagreeingFold(pctx, parent.id, 'start'))) {
    return report(parent, fold, { status: 'refused', refusals: [CHOICE_OVERTOOK] })
  }
  const child = await resolveChild(pctx, parent, fold.primaryChildKey)

  if (child === null) {
    // Applied and the child already gone: nothing to move. A crash between the
    // removal and the reload leaves the type behind, so a run that finds it
    // wrong finishes the reload; one that finds it right is a no-op.
    if (fold.appliedAt === undefined) {
      return report(parent, fold, {
        status: 'child-missing',
        refusals: [{ code: 'part-missing', part: partName(parent, fold) }],
      })
    }
    if (parent.type === fold.type) {
      return report(parent, fold, {
        status: 'already-applied',
        typeMatches: true,
      })
    }
    if (input.dryRun) {
      return report(parent, fold, {
        status: 'reload-pending',
        typeMatches: false,
      })
    }
    return await reloadAndCheck(pctx, parent, fold, null, null)
  }

  const grandChildren = await pctx.metaStore.directChildIds(child.id)
  if (grandChildren.length > 0) {
    return report(parent, fold, {
      status: input.dryRun ? 'dry-run' : 'refused',
      childDeviceId: child.id,
      refusals: [{ code: 'part-has-parts', part: partName(parent, fold) }],
    })
  }

  let leaving = input.leaving ?? []
  if (fold.appliedAt === undefined) {
    // What an earlier form left is on the row as it is now, not on the copy this run started with.
    const now = (await pctx.metaStore.rows.get(parent.id))?.meta ?? parent
    const others = await returnOtherSettings(pctx, deps, now, fold.primaryChildKey, !writes)
    if (others.refusals.length > 0) {
      return report(parent, fold, {
        status: input.dryRun ? 'dry-run' : 'refused',
        childDeviceId: child.id,
        refusals: [...others.refusals],
      })
    }
    if (!writes) leaving = [...leaving, ...others.leaving]
  }

  const installed = await deps.installedAddons()
  const preview = await deps.repoint({
    fromDeviceId: child.id,
    toDeviceId: parent.id,
    dryRun: true,
    targetBecomes: fold.type,
    ...(leaving.length === 0
      ? {}
      : {
          targetWithout: {
            refs: leaving.map(({ owner, kind, refId }) => ({ owner, kind, refId })),
          },
        }),
  })
  // What the parent already is named by, read before anything moves: such a reference is shared.
  const parentUse = await deps.usedBy(parent.id)
  const holders = new Set(preview.references.map((ref) => ref.owner))
  const previewRefusals = [...refusalsOf(preview, installed), ...unreadUse(parentUse, holders)]
  if (input.dryRun) {
    return report(parent, fold, {
      status: 'dry-run',
      childDeviceId: child.id,
      refusals: [...previewRefusals],
      repoint: preview,
      ...(await lostWithChild(deps, { child, parent, parentUse, preview })),
    })
  }
  if (previewRefusals.length > 0) {
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [...previewRefusals],
      repoint: preview,
    })
  }

  // The judging took time: the pick may have changed since, and a re-point is not undone.
  if (writes && (await dropDisagreeingFold(pctx, parent.id, 'before-repoint'))) {
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [CHOICE_OVERTOOK],
    })
  }
  const movedOf = (
    references: readonly DeviceRepointedReference[],
    settingsLost: readonly string[],
  ): ContainerFoldRepointed => ({
    childDeviceId: child.id,
    childStableId: child.meta.stableId,
    references: recordedReferences(references, child.id, parent.id, parentUse),
    settingsLost: [...settingsLost],
    child: {
      name: child.meta.name,
      location: child.meta.location ?? null,
      areaId: child.meta.areaId ?? null,
    },
  })
  const carried = await beginFold(
    pctx,
    parent.id,
    fold.primaryChildKey,
    child,
    movedOf(preview.references, preview.settingsLost),
  )
  if (carried === 'withdrawn') {
    logger.warn('container fold: the pick changed just before the re-point, nothing is applied', {
      tags: { deviceId: parent.id },
      meta: { childDeviceId: child.id },
    })
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [CHOICE_OVERTOOK],
    })
  }
  // Re-point first: the child's removal hooks delete what still points at it.
  const done = await deps.repoint({
    fromDeviceId: child.id,
    toDeviceId: parent.id,
    dryRun: false,
    targetBecomes: fold.type,
  })
  const doneRefusals = refusalsOf(done, installed)
  if (doneRefusals.length > 0) {
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [{ code: 'fold-incomplete' }, ...doneRefusals],
      repoint: done,
    })
  }

  const doneNow = movedOf(done.references, done.settingsLost)
  const recorded = await recordFold(pctx, parent.id, fold.primaryChildKey, {
    ...doneNow,
    references: unionReferences(carried, doneNow.references),
  })
  if (recorded === 'withdrawn') {
    pctx.host.ctx.logger.warn(
      'container fold: the declaration was withdrawn while it was being applied, the child is kept',
      { tags: { deviceId: parent.id }, meta: { childDeviceId: child.id } },
    )
    const undone = await undoWithdrawnFold(pctx, deps, parent.id, 'now')
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [CHOICE_OVERTOOK, ...undone.waiting],
      repoint: done,
    })
  }
  logger.info('container fold: re-pointed, removing the folded child', {
    tags: { deviceId: parent.id },
    meta: { childDeviceId: child.id, childKey: fold.primaryChildKey },
  })
  await carryChildIdentity(pctx, parent.id, child.id)
  await remove(pctx, { deviceId: child.id })

  return await reloadAndCheck(pctx, parent, recorded, child.id, done)
}
