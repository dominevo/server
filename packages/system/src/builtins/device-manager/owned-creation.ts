/**
 * Adding devices under the owner rule (D1256): the integration is known BEFORE the addon creates
 * anything, and an owner that cannot be written takes the new device away again. So a refusal, at
 * any point, leaves no device without its integration.
 */
import { errMsg, type IScopedLogger, userError } from '@dominevo/types'
import type { AdoptResult } from './adoption-job-engine.js'
import type { DeviceMetaStore } from './device-meta-store.js'
import type { DeviceOwners, OwningIntegration, ResolvedOwner } from './device-owner.js'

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

/** Add ONE device through `create`, which is handed the integration to put it under. */
export async function createOwned<T extends { readonly id: number }>(
  deps: OwnedCreationDeps,
  input: OwnedCreateInput,
  create: (integrationId: string | undefined) => Promise<T>,
): Promise<OwnedCreateResult<T>> {
  const owner = (await existingOwner(deps, input)) ?? (await deps.owners.resolve(input))
  if (owner.kind === 'none') return { device: await create(undefined), integration: null }
  const firstNewId = await nextDeviceId(deps)
  const device = await create(owner.id)
  const kept = input.requested === undefined ? await addonChoice(deps, device.id, owner) : null
  if (kept !== null) return { device, integration: kept }
  await assignOrUndo(deps, device.id, owner.id, firstNewId)
  return { device, integration: owner }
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
  const firstNewId = await nextDeviceId(deps)
  const result = await adopt()
  const failures: unknown[] = []
  for (const { parentDeviceId } of result.adopted) {
    try {
      await assignOrUndo(deps, parentDeviceId, input.integrationId, firstNewId)
    } catch (err) {
      failures.push(err)
    }
  }
  if (failures.length > 0) throw failures[0]
  return result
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
      'system.device-already-owned',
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

async function assignOrUndo(
  deps: OwnedCreationDeps,
  deviceId: number,
  integrationId: string,
  firstNewId: number,
): Promise<void> {
  try {
    await deps.owners.assign(deviceId, integrationId)
  } catch (err) {
    // A device that was there before this call is not this call's to delete.
    if (deviceId >= firstNewId) await undo(deps, deviceId)
    throw err
  }
}

async function undo(deps: OwnedCreationDeps, deviceId: number): Promise<void> {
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

/** Ids only go up (`allocateNextDeviceId`): a device at or past this one was created after now. */
async function nextDeviceId(deps: OwnedCreationDeps): Promise<number> {
  return (await deps.metaStore.readStore()).nextDeviceId ?? 1
}
