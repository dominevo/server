/**
 * Folding a container into the device it wraps (planning#1204).
 *
 * A provider declares that its container can become one device (a Matter node
 * exposing one lock endpoint is one lock). The operator applies the declaration
 * through `applyContainerFold`; this file is that apply. Every step can be run
 * again: a crash anywhere leaves a state the next run reads and resumes from.
 *
 *  1. Read the parent and its declaration; resolve the child it absorbs.
 *  2. Dry-run the re-point of the child's references (the C1 helper). A dry run
 *     stops here and reports.
 *     A child that has children of its own is refused first (`CHILD_HAS_CHILDREN`):
 *     removing it would cascade to them and nothing re-points them.
 *  3. Refuse when a required owner could not answer, or a reference cannot be
 *     re-pointed and the operator did not accept it.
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
  type ContainerFoldRecord,
  type ContainerFoldReport,
  type DeviceRepointReport,
  errMsg,
} from '@dominevo/types'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { remove } from './device-queries.js'

/**
 * Owners whose references a fold would destroy if left behind: each must answer
 * `ok` when it is installed, else the apply refuses. An owner not installed is
 * not listed by the registry, so it is not asked and holds nothing.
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
])

export interface ContainerFoldDeps {
  /** The C1 helper, bound to the owners and the settings store. */
  readonly repoint: (input: {
    readonly fromDeviceId: number
    readonly toDeviceId: number
    readonly dryRun: boolean
  }) => Promise<DeviceRepointReport>
}

export interface ContainerFoldInput {
  readonly deviceId: number
  readonly dryRun: boolean
  readonly acceptRefIds?: readonly string[] | undefined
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

/** Why an apply must not go ahead, from one re-point report. Empty means it may. */
export function refusalsOf(
  report: DeviceRepointReport,
  accepted: readonly string[],
): readonly string[] {
  const out: string[] = []
  for (const provider of report.providers) {
    if (provider.read !== 'ok' && REPOINT_REQUIRED.has(provider.addonId)) {
      const why =
        provider.read === 'failed' ? (provider.error ?? 'it failed') : 'it cannot re-point'
      out.push(`${provider.addonId} could not answer (${provider.read}): ${why}`)
    }
  }
  for (const ref of report.references) {
    if (ref.outcome === 'cannot-repoint' && !accepted.includes(ref.refId)) {
      out.push(
        `${ref.owner}: ${ref.label} cannot be re-pointed (${ref.detail}); accept ${ref.refId} to go on`,
      )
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
): Promise<ContainerFoldRecord | undefined> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(parentId)
    const fold = row?.meta.fold
    if (row === null || row === undefined || fold === undefined) return undefined
    const keys = row.meta.foldedChildKeys ?? []
    const next: ContainerFoldRecord = {
      ...fold,
      appliedAt: fold.appliedAt ?? Date.now(),
    }
    await pctx.metaStore.rows.patch(parentId, {
      fold: next,
      foldedChildKeys: keys.includes(childKey) ? [...keys] : [...keys, childKey],
    })
    return next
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

export async function applyContainerFold(
  pctx: ProviderContext,
  deps: ContainerFoldDeps,
  input: ContainerFoldInput,
): Promise<ContainerFoldReport> {
  const logger = pctx.host.ctx.logger
  const row = await pctx.metaStore.rows.get(input.deviceId)
  if (row === null || row === undefined)
    throw new Error(`container fold: no device ${input.deviceId}`)
  const parent = row.meta
  const fold = parent.fold
  if (fold === undefined) {
    return report(parent, undefined, {
      status: 'refused',
      refusals: ['the provider declared no fold for this device'],
    })
  }
  const child = await resolveChild(pctx, parent, fold.primaryChildKey)

  if (child === null) {
    // Applied and the child already gone: nothing to move. A crash between the
    // removal and the reload leaves the type behind, so a run that finds it
    // wrong finishes the reload; one that finds it right is a no-op.
    if (fold.appliedAt === undefined) {
      return report(parent, fold, {
        status: 'refused',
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
    logger.warn('container fold refused', {
      tags: { deviceId: parent.id },
      meta: { childDeviceId: child.id, refusals: [why] },
    })
    return report(parent, fold, {
      status: input.dryRun ? 'dry-run' : 'refused',
      childDeviceId: child.id,
      refusals: [why],
    })
  }

  const accepted = input.acceptRefIds ?? []
  const preview = await deps.repoint({
    fromDeviceId: child.id,
    toDeviceId: parent.id,
    dryRun: true,
  })
  const previewRefusals = refusalsOf(preview, accepted)
  if (input.dryRun) {
    return report(parent, fold, {
      status: 'dry-run',
      childDeviceId: child.id,
      refusals: [...previewRefusals],
      repoint: preview,
    })
  }
  if (previewRefusals.length > 0) {
    logger.warn('container fold refused', {
      tags: { deviceId: parent.id },
      meta: { childDeviceId: child.id, refusals: previewRefusals },
    })
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [...previewRefusals],
      repoint: preview,
    })
  }

  // Re-point first: the child's removal hooks delete what still points at it.
  const done = await deps.repoint({
    fromDeviceId: child.id,
    toDeviceId: parent.id,
    dryRun: false,
  })
  const doneRefusals = refusalsOf(done, accepted)
  if (doneRefusals.length > 0) {
    logger.warn('container fold stopped: the re-point did not complete, the child is kept', {
      tags: { deviceId: parent.id },
      meta: { childDeviceId: child.id, refusals: doneRefusals },
    })
    return report(parent, fold, {
      status: 'refused',
      childDeviceId: child.id,
      refusals: [...doneRefusals],
      repoint: done,
    })
  }

  const recorded = await recordFold(pctx, parent.id, fold.primaryChildKey)
  if (recorded === undefined)
    throw new Error(`container fold: device ${parent.id} lost its declaration`)
  logger.info('container fold: re-pointed, removing the folded child', {
    tags: { deviceId: parent.id },
    meta: { childDeviceId: child.id, childKey: fold.primaryChildKey },
  })
  await remove(pctx, { deviceId: child.id })

  return await reloadAndCheck(pctx, parent, recorded, child.id, done)
}
