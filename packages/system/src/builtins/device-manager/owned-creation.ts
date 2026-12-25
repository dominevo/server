/**
 * Adding devices under the owner rule (D1256): the integration is known BEFORE the addon creates
 * anything, and an owner that cannot be written takes the new device away again. Only a device this
 * very add made is taken away: in doubt it stays, and the log names it.
 */
import { errMsg, type IScopedLogger, readErrorI18n, userError } from '@dominevo/types'
import type { AdoptResult } from './adoption-job-engine.js'
import type { DeviceMetaStore } from './device-meta-store.js'
import { hasOwner } from './device-meta-types.js'
import {
  DEVICE_ALREADY_OWNED,
  type DeviceOwners,
  type OwningIntegration,
  type ResolvedOwner,
} from './device-owner.js'

export interface OwnedCreationDeps {
  readonly owners: DeviceOwners
  readonly metaStore: DeviceMetaStore
  readonly logger: IScopedLogger
  /** Delete a device with its children (`deviceManager.remove`). */
  readonly remove: (deviceId: number) => Promise<unknown>
}

export interface OwnedCreateInput {
  readonly addonId: string
  /** The integration the caller named; absent = the hub decides. */
  readonly requested?: string | undefined
  /** The device being added, when it is known before it exists. */
  readonly stableId?: string | undefined
}

export interface OwnedCreateResult<T> {
  readonly device: T
  readonly integration: OwningIntegration | null
}

/** One running add: what it needs to judge whether a device is its own to take away. */
interface RunningAdd {
  /** Ids only go up (`allocateNextDeviceId`): a device below this one was there before. */
  readonly firstNewId: number
  readonly alone: () => boolean
}

/** Add ONE device through `create`, which is handed the integration to put it under. */
export async function createOwned<T extends { readonly id: number }>(
  deps: OwnedCreationDeps,
  input: OwnedCreateInput,
  create: (integrationId: string | undefined) => Promise<T>,
): Promise<OwnedCreateResult<T>> {
  const owner = (await existingOwner(deps, input)) ?? (await deps.owners.resolve(input))
  if (owner.kind === 'none') return { device: await create(undefined), integration: null }
  return whileOpen(deps, input.addonId, async (add) => {
    const device = await createOrClean(deps, input, add, () => create(owner.id))
    const kept = input.requested === undefined ? await addonChoice(deps, device.id, owner) : null
    if (kept !== null) return { device, integration: kept }
    await settle(deps, device.id, owner.id, add)
    return { device, integration: owner }
  })
}

/**
 * Adopt a batch under the integration the caller named, which is checked first. Every device that
 * landed is judged before a refusal is thrown, so one of them never hides the others.
 */
export async function adoptOwned(
  deps: OwnedCreationDeps,
  input: { readonly addonId: string; readonly integrationId: string },
  adopt: () => Promise<AdoptResult>,
): Promise<AdoptResult> {
  await deps.owners.requireHome(input.addonId, input.integrationId)
  return whileOpen(deps, input.addonId, async (add) => {
    const result = await adopt()
    const failures: unknown[] = []
    for (const { parentDeviceId } of result.adopted) {
      try {
        await settle(deps, parentDeviceId, input.integrationId, add)
      } catch (err) {
        failures.push(err)
      }
    }
    if (failures.length > 0) throw failures[0]
    return result
  })
}

async function whileOpen<T>(
  deps: OwnedCreationDeps,
  addonId: string,
  run: (add: RunningAdd) => Promise<T>,
): Promise<T> {
  // Opened before the id is read: an add that starts in between is seen as overlapping.
  const open = deps.owners.adds.open(addonId)
  try {
    const firstNewId = (await deps.metaStore.readStore()).nextDeviceId ?? 1
    return await run({ firstNewId, alone: open.alone })
  } finally {
    open.close()
  }
}

/** The device is already there: it keeps its integration, and another one is refused up front. */
async function existingOwner(
  deps: OwnedCreationDeps,
  input: OwnedCreateInput,
): Promise<ResolvedOwner | null> {
  if (input.stableId === undefined) return null
  const row = await deps.metaStore.rows.findByStableId(input.addonId, input.stableId)
  if (row === null) return null
  const owner = await deps.owners.current(row.meta)
  if (owner === null) return null
  if (input.requested !== undefined && input.requested !== owner.id) {
    deps.logger.warn('device owner: refused, the device already has an integration', {
      tags: { deviceId: row.meta.id, integrationId: owner.id },
      meta: { asked: input.requested },
    })
    throw userError(
      DEVICE_ALREADY_OWNED,
      { device: row.meta.name, integration: owner.name },
      `"${row.meta.name}" already belongs to the integration "${owner.name}".`,
    )
  }
  return owner
}

/**
 * Nobody named an integration and the addon put the device under another of its OWN: the addon
 * knows its device, so that one stands. Null when there is nothing to keep.
 */
async function addonChoice(
  deps: OwnedCreationDeps,
  deviceId: number,
  resolved: OwningIntegration,
): Promise<OwningIntegration | null> {
  const row = await deps.metaStore.rows.get(deviceId)
  if (row === null) return null
  const chosen = await deps.owners.current(row.meta)
  if (chosen === null || chosen.id === resolved.id) return null
  deps.logger.warn('device owner: the addon chose another of its integrations, keeping it', {
    tags: { deviceId, integrationId: chosen.id },
    meta: { resolved: resolved.id },
  })
  return chosen
}

/**
 * The addon failed after it reserved the row (its integration was refused before the device was
 * registered): the empty row goes too, when it is known to be this add's.
 */
async function createOrClean<T>(
  deps: OwnedCreationDeps,
  input: OwnedCreateInput,
  add: RunningAdd,
  create: () => Promise<T>,
): Promise<T> {
  try {
    return await create()
  } catch (err) {
    if (input.stableId !== undefined) {
      const row = await deps.metaStore.rows.findByStableId(input.addonId, input.stableId)
      if (row !== null && !row.registered && !hasOwner(row.meta) && row.meta.id >= add.firstNewId) {
        await undo(deps, row.meta.id, add)
      }
    }
    throw err
  }
}

/** Write the owner of a device that landed; an owner it cannot have takes a NEW device away. */
async function settle(
  deps: OwnedCreationDeps,
  deviceId: number,
  integrationId: string,
  add: RunningAdd,
): Promise<void> {
  try {
    await deps.owners.confirm(deviceId, integrationId)
  } catch (err) {
    if (await mayUndo(deps, deviceId, integrationId, add.firstNewId, err)) {
      await undo(deps, deviceId, add)
    }
    throw err
  }
}

/** New since this add began, and under no integration but the one this add gave it. */
async function mayUndo(
  deps: OwnedCreationDeps,
  deviceId: number,
  integrationId: string,
  firstNewId: number,
  refusal: unknown,
): Promise<boolean> {
  if (deviceId < firstNewId) return false
  // It has an integration, which another add gave it: a good device, and not this add's.
  if (readErrorI18n(refusal)?.code === DEVICE_ALREADY_OWNED) return false
  const row = await deps.metaStore.rows.get(deviceId)
  return row !== null && (!hasOwner(row.meta) || row.meta.integrationId === integrationId)
}

async function undo(deps: OwnedCreationDeps, deviceId: number, add: RunningAdd): Promise<void> {
  if (!add.alone()) {
    deps.logger.error(
      'device owner: a device with no integration was not removed, another add of its addon ran at the same time and may have made it',
      { tags: { deviceId } },
    )
    return
  }
  try {
    await deps.remove(deviceId)
    deps.logger.warn('device owner: the new device was removed, its integration was refused', {
      tags: { deviceId },
    })
  } catch (err) {
    deps.logger.error('device owner: a device with no integration could not be removed', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
  }
}
