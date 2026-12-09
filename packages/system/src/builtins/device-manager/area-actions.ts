/**
 * Areas as records with an id (planning#961): one recursive kind replaces rooms and zones.
 *
 * A rename, a new icon or a move under another parent is ONE write to ONE `areas` record;
 * no device is rewritten (a device row carries only `areaId`). A name is unique across all
 * areas. Refusals are typed by code: `system.area-not-found`, `system.area-name-taken`,
 * `system.area-cycle`. The cycle check is `wouldCreateCycle` from `@dominevo/types`, the
 * same function the UI's parent picker uses, evaluated here so a client that offered a bad
 * parent is still refused.
 *
 * The old room/zone/location methods stay beside these until the migration and the client
 * move have landed; nothing here reads them.
 */
import { randomUUID } from 'node:crypto'
import {
  EventCategory,
  userError,
  wouldCreateCycle,
  type Area,
  type AreaBody,
  type IDeviceManagerProvider,
} from '@dominevo/types'
import { EntityNameTakenError, EntityNotFoundError } from '../../records/named-entity-store.js'
import { collectDescendants } from './device-meta-actions.js'
import type { ProviderContext } from './device-provider-context.js'

/** Drop a field when the patch says `null`, keep it when absent, set it otherwise. */
function applied<T>(patch: T | null | undefined, current: T | undefined): T | undefined {
  if (patch === undefined) return current
  if (patch === null) return undefined
  return patch
}

function areaNotFound(id: string): Error {
  return userError('system.area-not-found', undefined, `[device-manager] area not found: ${id}`)
}

function requireArea(pctx: ProviderContext, id: string): Area {
  const area = pctx.areas.areas.get(id)
  if (area === null) throw areaNotFound(id)
  return area
}

function emitAreaChanged(pctx: ProviderContext, deviceId: number, value: string | null): void {
  pctx.host.ctx.eventBus.emit({
    id: randomUUID(),
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceMetaChanged,
    data: { deviceId, field: 'areaId', value },
  })
}

/** The tree changed (an area made, renamed, moved or deleted): tell the hub's grant mirror. */
function emitAreaTreeChanged(pctx: ProviderContext): void {
  pctx.host.ctx.eventBus.emit({
    id: randomUUID(),
    timestamp: new Date(),
    source: { type: 'system', id: 'device-manager' },
    category: EventCategory.DeviceMetaChanged,
    data: { field: 'areaTree' },
  })
}

export async function listAreas(
  pctx: ProviderContext,
): ReturnType<IDeviceManagerProvider['listAreas']> {
  return [...pctx.areas.areas.list()]
}

export async function ensureArea(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['ensureArea']>[0],
): ReturnType<IDeviceManagerProvider['ensureArea']> {
  return pctx.areas
    .withAreaWriteLock(() => ensureAreaLocked(pctx, input))
    .finally(() => emitAreaTreeChanged(pctx))
}

async function ensureAreaLocked(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['ensureArea']>[0],
): ReturnType<IDeviceManagerProvider['ensureArea']> {
  if (input.parentId !== null) requireArea(pctx, input.parentId)
  const body: Omit<AreaBody, 'name'> = {
    parentId: input.parentId,
    ...(input.icon !== undefined ? { icon: input.icon } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.colour !== undefined ? { colour: input.colour } : {}),
  }
  const area = await pctx.areas.areas.ensure(input.name, body)
  // `ensure` answers the area that already has the folded name, wherever it sits: the same
  // name under ANOTHER parent is a different area asked for, and a name is unique everywhere.
  if (area.parentId !== input.parentId) {
    throw userError(
      'system.area-name-taken',
      undefined,
      `[device-manager] an area named "${area.name}" already exists`,
    )
  }
  return area
}

export async function updateArea(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['updateArea']>[0],
): ReturnType<IDeviceManagerProvider['updateArea']> {
  return pctx.areas
    .withAreaWriteLock(() => updateAreaLocked(pctx, input))
    .finally(() => emitAreaTreeChanged(pctx))
}

async function updateAreaLocked(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['updateArea']>[0],
): ReturnType<IDeviceManagerProvider['updateArea']> {
  const { id, patch } = input
  requireArea(pctx, id)
  if (patch.parentId !== undefined && patch.parentId !== null) {
    requireArea(pctx, patch.parentId)
  }
  if (
    patch.parentId !== undefined &&
    wouldCreateCycle(pctx.areas.areas.list(), id, patch.parentId)
  ) {
    throw userError(
      'system.area-cycle',
      undefined,
      `[device-manager] area ${id} cannot move under itself or one of its descendants`,
    )
  }
  try {
    return await pctx.areas.areas.update(id, (current) => {
      const next: AreaBody = {
        name: patch.name ?? current.name,
        icon: applied(patch.icon, current.icon),
        description: applied(patch.description, current.description),
        colour: applied(patch.colour, current.colour),
        order: applied(patch.order, current.order),
        parentId: patch.parentId === undefined ? current.parentId : patch.parentId,
      }
      return next
    })
  } catch (err) {
    if (err instanceof EntityNotFoundError) throw areaNotFound(id)
    if (err instanceof EntityNameTakenError) {
      throw userError('system.area-name-taken', undefined, `[device-manager] ${err.message}`)
    }
    throw err
  }
}

export async function deleteArea(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['deleteArea']>[0],
): ReturnType<IDeviceManagerProvider['deleteArea']> {
  return pctx.areas
    .withAreaWriteLock(() => deleteAreaLocked(pctx, input))
    .finally(() => emitAreaTreeChanged(pctx))
}

async function deleteAreaLocked(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['deleteArea']>[0],
): ReturnType<IDeviceManagerProvider['deleteArea']> {
  const area = pctx.areas.areas.get(input.id)
  if (area === null) return { movedAreas: 0, movedDevices: 0 }
  const parentId = area.parentId
  // The record goes LAST: a crash in between leaves the area in place with some of its
  // contents already moved, which the next delete finishes — nothing is orphaned.
  const children = pctx.areas.areas.list().filter((child) => child.parentId === input.id)
  for (const child of children) {
    await pctx.areas.areas.update(child.id, (current) => ({
      ...current,
      parentId,
    }))
  }
  const moved = await pctx.metaStore.withMetaWriteLock(async () => {
    const out: number[] = []
    for (const row of await pctx.metaStore.rows.listAll()) {
      if ((row.meta.areaId ?? null) !== input.id) continue
      await pctx.metaStore.rows.patch(row.meta.id, { areaId: parentId })
      out.push(row.meta.id)
    }
    return out
  })
  await pctx.areas.areas.delete(input.id)
  for (const deviceId of moved) emitAreaChanged(pctx, deviceId, parentId)
  return { movedAreas: children.length, movedDevices: moved.length }
}

export async function setDeviceArea(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['setDeviceArea']>[0],
): ReturnType<IDeviceManagerProvider['setDeviceArea']> {
  return pctx.areas.withAreaWriteLock(() => setDeviceAreaLocked(pctx, input))
}

async function setDeviceAreaLocked(
  pctx: ProviderContext,
  input: Parameters<IDeviceManagerProvider['setDeviceArea']>[0],
): Promise<void> {
  const { deviceId, areaId } = input
  if (areaId !== null) requireArea(pctx, areaId)
  const cascaded: number[] = []
  const failed: Array<{ id: number; error: unknown }> = []
  await pctx.metaStore.withMetaWriteLock(async () => {
    const persisted = await pctx.metaStore.resolvePersistedById(deviceId)
    if (!persisted) throw new Error(`[device-manager] setDeviceArea: unknown device id=${deviceId}`)
    await pctx.metaStore.rows.patch(deviceId, { areaId })
    for (const descendant of await collectDescendants(pctx.metaStore, deviceId)) {
      try {
        await pctx.metaStore.rows.patch(descendant.id, { areaId })
        cascaded.push(descendant.id)
      } catch (err) {
        failed.push({ id: descendant.id, error: err })
      }
    }
  })
  emitAreaChanged(pctx, deviceId, areaId)
  for (const childId of cascaded) emitAreaChanged(pctx, childId, areaId)
  if (cascaded.length > 0 || failed.length > 0) {
    pctx.host.ctx.logger.info('setDeviceArea: cascaded area to descendants', {
      tags: { deviceId },
      meta: { areaId, updated: cascaded.length, failed: failed.length },
    })
  }
  if (failed.length > 0) {
    pctx.host.ctx.logger.error(
      'setDeviceArea: cascade partially failed — some descendants NOT aligned to the new area',
      {
        tags: { deviceId },
        meta: {
          areaId,
          failedIds: failed.map((f) => f.id),
          errors: failed.map((f) => (f.error instanceof Error ? f.error.message : String(f.error))),
        },
      },
    )
  }
}

/**
 * The area a legacy `setLocation` input names: the id when `locationId` is an area id, the
 * area with that folded name for `location` text, `null` when the input clears, `undefined`
 * when no area owns it (the legacy room path decides).
 */
export function areaIdNamedBy(
  pctx: ProviderContext,
  input: { readonly location?: string | null; readonly locationId?: string | null },
): string | null | undefined {
  if (input.locationId !== undefined) {
    if (input.locationId === null) return null
    return pctx.areas.areas.get(input.locationId)?.id
  }
  if (input.location === undefined || input.location === null) return undefined
  return pctx.areas.areas.findByName(input.location.trim())?.id
}
