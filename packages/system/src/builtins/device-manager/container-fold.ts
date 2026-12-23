/**
 * Folding a container into the device it wraps (planning#1204).
 *
 * A provider declares that its container can become one device (a Matter node
 * exposing one lock endpoint is one lock). Device-manager applies the declaration
 * by itself (`createFoldAutopilot`): a register of the parent or of its child, and
 * a boot pass, run it. A clean dry run is applied; one that is not clean applies
 * nothing, warns once per changed set of blockers, and is retried by the next
 * register. Every step can be run again: a crash anywhere leaves a state the next
 * run reads and resumes from.
 *
 *  1. Read the parent and its declaration; resolve the child it absorbs.
 *  2. Dry-run the re-point of the child's references (the C1 helper).
 *     A child that has children of its own is refused first (`CHILD_HAS_CHILDREN`):
 *     removing it would cascade to them and nothing re-points them.
 *  3. Refuse when a required owner could not answer, or a reference cannot be
 *     re-pointed.
 *  4. Re-point for real, BEFORE the child goes: its removal hooks delete the
 *     automations that target it and the exports that carry it.
 *  5. Under the meta write lock, stamp `appliedAt` and add the child's key to
 *     `foldedChildKeys` on the parent. That durable list, not the tombstone (a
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
  type ContainerFoldReport,
  type DeviceRepointInput,
  type DeviceRepointReport,
  errMsg,
} from '@dominevo/types'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { remove } from './device-queries.js'

/**
 * Owners whose references a fold would destroy if left behind: each must answer
 * `ok` when it is installed, else the apply refuses. "Installed" comes from the
 * addon roster, never from the capability list: an owner that is installed but has
 * not registered its hook yet (a forked addon coming up after device-manager) is
 * absent from that list and would read as "holds nothing" while it holds the
 * child's exports and automations. An owner that is not installed holds nothing.
 */
export const REPOINT_REQUIRED: ReadonlySet<string> = new Set([
  DEVICE_MANAGER_REPOINT_OWNER,
  'core-blocks',
  'pipeline-analytics',
  'export-hap',
  'export-alexa',
  'export-google',
  'export-onvif',
  'homeassistant-export',
  // Carries an endpoint child's per-device settings onto the node that folds into it.
  'matter-broker',
  // Carries an actuator child's per-device settings onto the container that folds into it.
  'provider-homematic',
])

/**
 * Owners whose references a PHONE merge would strand (planning#1301): two records of one phone
 * become one, and the removed record's app target, automations and notification rules must have
 * moved first. `core-notifier` holds the groups that name the phone; the personal devices hold the
 * mutes, call lists and watches. Judged against the roster, like the fold's owners.
 */
export const PHONE_MERGE_REPOINT_REQUIRED: ReadonlySet<string> = new Set([
  DEVICE_MANAGER_REPOINT_OWNER,
  'core-blocks',
  'pipeline-analytics',
  'core-notifier',
  'provider-personal-devices',
])

export interface ContainerFoldDeps {
  /** The C1 helper, bound to the owners and the settings store. */
  readonly repoint: (input: DeviceRepointInput) => Promise<DeviceRepointReport>
  /** The addon ids installed on the hub (the roster, not the capability list). A failure throws: not known is not none. */
  readonly installedAddons: () => Promise<ReadonlySet<string>>
}

export interface ContainerFoldInput {
  readonly deviceId: number
  readonly dryRun: boolean
  /** Judge THIS declaration instead of the stored one (a form the operator is trying: planning#1459). Never with `dryRun: false`. */
  readonly foldOverride?: ContainerFoldDeclaration
}

interface ChildRow {
  readonly id: number
  readonly meta: PersistedDeviceMeta
}

/** `${parent.stableId}-${key}`, soft-linked to the parent: the accessory convention (`childLayout`). */
async function resolveChild(
  pctx: ProviderContext,
  parent: PersistedDeviceMeta,
  key: string,
): Promise<ChildRow | null> {
  const ids = await pctx.metaStore.directChildIds(parent.id)
  if (ids.length === 0) return null
  const rows = await pctx.metaStore.rows.getMany([...ids])
  for (const id of ids) {
    const row = rows.get(id)
    if (row === undefined) continue
    if (row.meta.stableId === `${parent.stableId}-${key}` && row.meta.linkDeviceId === parent.id) {
      return { id, meta: row.meta }
    }
  }
  return null
}

/** The refusal prefix for a child that owns children: removal would cascade to them. */
export const CHILD_HAS_CHILDREN = 'child-has-children'

/** The refusal prefix for a required owner that is installed but has not registered its hook yet. */
export const OWNER_NOT_READY = 'owner-not-ready'

/**
 * The refusal prefix for a required owner that answered `failed` or `cannot`: it is there but could
 * not judge (its template store is not ready, say). Its readiness is the retry, as for `owner-not-ready`.
 */
export const OWNER_FAILED = 'owner-failed'

/** The refusal prefix for per-device settings that could not be listed: unknown is not nothing (D315). */
export const SETTINGS_UNKNOWN = 'settings-unknown'

/** Why an apply must not go ahead, from one re-point report. Empty means it may. */
export function refusalsOf(
  report: DeviceRepointReport,
  installed: ReadonlySet<string>,
  required: ReadonlySet<string> = REPOINT_REQUIRED,
): readonly string[] {
  const out: string[] = []
  for (const owner of required) {
    if (owner === DEVICE_MANAGER_REPOINT_OWNER || !installed.has(owner)) continue
    if (!report.providers.some((p) => p.addonId === owner)) {
      out.push(
        `${OWNER_NOT_READY}:${owner}: it is installed but has not registered its device-removal-hook yet`,
      )
    }
  }
  for (const entry of report.settingsLost) {
    if (entry.startsWith('unknown:')) {
      out.push(
        `${SETTINGS_UNKNOWN}: the child's per-device settings could not be listed (${entry})`,
      )
    }
  }
  for (const provider of report.providers) {
    if (provider.read !== 'ok' && required.has(provider.addonId)) {
      const why =
        provider.read === 'failed' ? (provider.error ?? 'it failed') : 'it cannot re-point'
      out.push(`${OWNER_FAILED}:${provider.addonId} could not answer (${provider.read}): ${why}`)
    }
  }
  for (const ref of report.references) {
    if (ref.outcome === 'cannot-repoint') {
      out.push(`${ref.owner}: ${ref.label} (${ref.refId}) cannot be re-pointed: ${ref.detail}`)
    }
  }
  return out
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
    const next: ContainerFoldRecord = {
      ...fold,
      appliedAt: fold.appliedAt ?? Date.now(),
      repointed: fold.repointed ?? repointed,
    }
    await pctx.metaStore.rows.patch(parentId, {
      fold: next,
      foldedChildKeys: keys.includes(childKey) ? [...keys] : [...keys, childKey],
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

const CHOICE_OVERTOOK =
  "the operator's choice of form changed while the fold was being applied: nothing was applied"

/**
 * What the operator set on the child that the parent has no answer for: the
 * room (with its area), the name they typed, the icon they chose and the tile
 * choice (the main value and controls). Fills what
 * is EMPTY on the parent only — whatever the operator set on the parent wins.
 * Idempotent, so a resumed run writes nothing twice. The child's history,
 * per-device settings and tags are not carried (the settings are listed as lost
 * by the re-point).
 */
async function carryChildIdentity(
  pctx: ProviderContext,
  parentId: number,
  childId: number,
): Promise<void> {
  await pctx.metaStore.withMetaWriteLock(async () => {
    const rows = await pctx.metaStore.rows.getMany([parentId, childId])
    const parent = rows.get(parentId)?.meta
    const child = rows.get(childId)?.meta
    if (parent === undefined || child === undefined) return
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
    if (Object.keys(patch).length === 0) return
    await pctx.metaStore.rows.patch(parentId, patch)
  })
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
  const refusals: string[] = []
  try {
    const provider = await pctx.host.requireDeviceProvider(parent.addonId)
    await provider.reloadDevice({ stableId: parent.stableId })
  } catch (err: unknown) {
    logger.error('container fold: the parent could not be reloaded', {
      tags: { deviceId: parent.id },
      meta: { addonId: parent.addonId, error: errMsg(err) },
    })
    refusals.push(`the parent could not be reloaded: ${errMsg(err)}`)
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
      refusals: ['the provider declared no fold for this device'],
    })
  }
  const writes = !input.dryRun && input.foldOverride === undefined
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
        refusals: [`the child "${fold.primaryChildKey}" does not exist under this device`],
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
    const why = `${CHILD_HAS_CHILDREN}: "${fold.primaryChildKey}" has ${grandChildren.length} child device(s) of its own, and removing it would remove them`
    return report(parent, fold, {
      status: input.dryRun ? 'dry-run' : 'refused',
      childDeviceId: child.id,
      refusals: [why],
    })
  }

  const installed = await deps.installedAddons()
  const preview = await deps.repoint({
    fromDeviceId: child.id,
    toDeviceId: parent.id,
    dryRun: true,
    targetBecomes: fold.type,
  })
  const previewRefusals = refusalsOf(preview, installed)
  if (input.dryRun) {
    return report(parent, fold, {
      status: 'dry-run',
      childDeviceId: child.id,
      refusals: [...previewRefusals],
      repoint: preview,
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
      refusals: doneRefusals.map((r) => `the re-point did not complete, the child is kept: ${r}`),
      repoint: done,
    })
  }

  const recorded = await recordFold(pctx, parent.id, fold.primaryChildKey, {
    childDeviceId: child.id,
    childStableId: child.meta.stableId,
    references: done.references
      .filter((ref) => ref.outcome === 'repointed' || ref.outcome === 'merged')
      .map((ref) => ({
        owner: ref.owner,
        refId: ref.refId,
        kind: ref.kind,
        label: ref.label,
        outcome: ref.outcome,
      })),
    settingsLost: [...done.settingsLost],
  })
  if (recorded === 'withdrawn') {
    pctx.host.ctx.logger.warn(
      'container fold: the declaration was withdrawn while it was being applied, the child is kept',
      { tags: { deviceId: parent.id }, meta: { childDeviceId: child.id } },
    )
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [CHOICE_OVERTOOK],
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

/** Why a pass was run: a register runs a parent that has not been applied, and reloads an applied one once; a boot reloads again. */
export type FoldPassReason = 'register' | 'boot'

export interface FoldAutopilot {
  /** A device registered: it may be a parent with a declaration, or the child one waits for. */
  onRegistered(deviceIds: readonly (number | null | undefined)[]): void
  /** A `device-removal-hook` provider became ready: re-judge the parents that waited for an owner. */
  onOwnerReady(): void
  /** The boot pass over every parent with a declaration; resolves when each has been judged. */
  reconcile(deviceIds: readonly number[]): Promise<void>
  /** What applying `fold` to a device would do, judged without storing it or changing anything. */
  preview(deviceId: number, fold: ContainerFoldDeclaration): Promise<ContainerFoldReport>
  /** Apply the declaration stored on a device now, behind any pass already running, and say what happened. */
  apply(deviceId: number): Promise<ContainerFoldReport>
}

/**
 * Applies a declared fold without an operator (planning#1204, amended). A clean
 * run is applied; a run that is not clean applies nothing and warns ONCE for that
 * set of blockers (the next pass with the same blockers stays quiet, a changed
 * set warns again). No timer: the triggers are the declaration arriving through a
 * register, the child's own register, and the boot pass. An applied fold is
 * frozen and never run again by a register.
 */
export function createFoldAutopilot(pctx: ProviderContext, deps: ContainerFoldDeps): FoldAutopilot {
  const logger = pctx.host.ctx.logger
  /** The blockers last warned about, per parent. */
  const warned = new Map<number, string>()
  /** One pass at a time per parent: a trigger during a pass queues behind it. */
  const chain = new Map<number, Promise<void>>()
  /** Parents a register already reloaded once in this process. */
  const reloadTried = new Set<number>()
  /** Parents whose last refusal was an owner that was not ready: that owner's readiness retries them. */
  const waitingForOwner = new Set<number>()

  const judge = async (deviceId: number, reason: FoldPassReason): Promise<void> => {
    const row = await pctx.metaStore.rows.get(deviceId)
    const fold = row?.meta.fold
    if (row === null || row === undefined || fold === undefined) {
      warned.delete(deviceId)
      waitingForOwner.delete(deviceId)
      return
    }
    // Applied is frozen. What is left to do is a child a crash left behind, or a reload
    // that did not land (a fold stamped at the first register, an older provider): a
    // register reloads once per process and the boot pass again, because the reload
    // itself registers the parent and a provider that keeps building the old type would
    // otherwise loop.
    if (fold.appliedAt !== undefined) {
      if (row.meta.type === fold.type) {
        warned.delete(deviceId)
        return
      }
      if (reason === 'register' && reloadTried.has(deviceId)) return
    }
    const result = await runContainerFold(pctx, deps, { deviceId, dryRun: false })
    if (result.status === 'child-missing') {
      // Nothing left to fold: stop waiting for an owner on its behalf.
      waitingForOwner.delete(deviceId)
      return
    }
    if (result.status === 'refused') {
      if (
        result.refusals.some((r) => r.startsWith(OWNER_NOT_READY) || r.startsWith(OWNER_FAILED))
      ) {
        waitingForOwner.add(deviceId)
      } else waitingForOwner.delete(deviceId)
      const signature = [...result.refusals].sort().join('\n')
      if (warned.get(deviceId) === signature) return
      warned.set(deviceId, signature)
      logger.warn('container fold not applied: it is blocked, nothing changed', {
        tags: { deviceId },
        meta: {
          childDeviceId: result.childDeviceId,
          declaredType: result.declaredType,
          blockedBy: result.refusals,
        },
      })
      return
    }
    warned.delete(deviceId)
    waitingForOwner.delete(deviceId)
    reloadTried.add(deviceId)
    if (result.status === 'already-applied') return
    logger.info('container fold applied', {
      tags: { deviceId },
      meta: {
        status: result.status,
        childDeviceId: result.childDeviceId,
        settingsLost: result.repoint?.settingsLost ?? [],
        externalIdentityChange: result.repoint?.externalIdentityChange ?? [],
      },
    })
  }

  const schedule = (deviceId: number, reason: FoldPassReason): Promise<void> => {
    const prior = chain.get(deviceId) ?? Promise.resolve()
    const next = prior
      .then(() => judge(deviceId, reason))
      .catch((err: unknown) => {
        logger.error('container fold: the pass failed, the next register retries it', {
          tags: { deviceId },
          meta: { error: errMsg(err) },
        })
      })
    chain.set(deviceId, next)
    void next.then(() => {
      if (chain.get(deviceId) === next) chain.delete(deviceId)
    })
    return next
  }

  return {
    onRegistered(deviceIds) {
      for (const id of new Set(deviceIds)) {
        if (typeof id === 'number') void schedule(id, 'register')
      }
    },
    onOwnerReady() {
      for (const id of [...waitingForOwner]) void schedule(id, 'register')
    },
    async reconcile(deviceIds) {
      await Promise.all(deviceIds.map((id) => schedule(id, 'boot')))
    },
    preview(deviceId, fold) {
      return runContainerFold(pctx, deps, { deviceId, dryRun: true, foldOverride: fold })
    },
    apply(deviceId) {
      const prior = chain.get(deviceId) ?? Promise.resolve()
      const run = prior.then(() => runContainerFold(pctx, deps, { deviceId, dryRun: false }))
      const settled = run.then(
        () => undefined,
        () => undefined,
      )
      chain.set(deviceId, settled)
      void settled.then(() => {
        if (chain.get(deviceId) === settled) chain.delete(deviceId)
      })
      return run.then((result) => {
        reloadTried.add(deviceId)
        warned.delete(deviceId)
        return result
      })
    },
  }
}
