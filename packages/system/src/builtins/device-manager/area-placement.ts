/**
 * Placement by NAME for an assistant (planning#1455). The model is the current one: an area is a
 * record with a `parentId` (a zone is a root, a room a child); a device row carries `areaId`.
 * These functions only resolve names, say in plain words what would happen, and then delegate to
 * `area-actions` — no second store, no legacy room / zone / location method.
 *
 * An area name that no area owns is refused with the closest existing names; making one needs the
 * explicit `create` input, and the preview says so.
 */
import {
  userError,
  type Area,
  type IDeviceManagerProvider,
  type PlaceAreaInput,
  type PlaceAreaPreview,
  type PlaceDeviceInput,
  type PlaceDevicePreview,
} from '@dominevo/types'
import * as areaActions from './area-actions.js'
import { collectDescendants } from './device-meta-actions.js'
import type { ProviderContext } from './device-provider-context.js'

const CLOSEST_LIMIT = 3

function fold(text: string): string {
  return text.trim().toLowerCase()
}

/** Edit distance, small inputs only (area names). */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] ?? 0
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0
      row[j] = Math.min(
        above + 1,
        (row[j - 1] ?? 0) + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return row[b.length] ?? 0
}

function closestNames(pctx: ProviderContext, ref: string): string[] {
  const wanted = fold(ref)
  return pctx.areas.areas
    .list()
    .map((area) => ({ name: area.name, score: distance(wanted, fold(area.name)) }))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .slice(0, CLOSEST_LIMIT)
    .map((entry) => entry.name)
}

function unknownArea(pctx: ProviderContext, ref: string): Error {
  const names = closestNames(pctx, ref)
  const hint =
    names.length > 0 ? ` Closest existing areas: ${names.join(', ')}.` : ' No area exists yet.'
  return userError(
    'system.area-not-found',
    undefined,
    `[device-manager] no area named "${ref}".${hint}`,
  )
}

/** An existing area by id, else by folded name; `null` when none owns the reference. */
function findArea(pctx: ProviderContext, ref: string): Area | null {
  return pctx.areas.areas.get(ref) ?? pctx.areas.areas.findByName(ref.trim())
}

function requireExisting(pctx: ProviderContext, ref: string): Area {
  const area = findArea(pctx, ref)
  if (area === null) throw unknownArea(pctx, ref)
  return area
}

/** "Zone > Room" — the chain from the root down to the area. */
function pathOf(pctx: ProviderContext, area: Area): string {
  const names: string[] = [area.name]
  let parentId = area.parentId
  const seen = new Set<string>([area.id])
  while (parentId !== null && !seen.has(parentId)) {
    const parent = pctx.areas.areas.get(parentId)
    if (parent === null) break
    names.unshift(parent.name)
    seen.add(parent.id)
    parentId = parent.parentId
  }
  return names.join(' > ')
}

interface DevicePlan {
  readonly deviceName: string
  readonly from: string | null
  readonly existing: Area | null
  readonly parent: Area | null
  readonly createsArea: boolean
  readonly to: string
  readonly cascadesToDevices: number
}

async function planDevice(pctx: ProviderContext, input: PlaceDeviceInput): Promise<DevicePlan> {
  const persisted = await pctx.metaStore.resolvePersistedById(input.deviceId)
  if (persisted === null) {
    throw new Error(`[device-manager] unknown device id=${input.deviceId}`)
  }
  const currentId = persisted.meta.areaId ?? null
  const current = currentId === null ? null : pctx.areas.areas.get(currentId)
  const existing = findArea(pctx, input.area)
  const cascades = (await collectDescendants(pctx.metaStore, input.deviceId)).length
  const base = {
    deviceName: persisted.meta.name,
    from: current === null ? null : pathOf(pctx, current),
    cascadesToDevices: cascades,
  }
  if (existing !== null) {
    return {
      ...base,
      existing,
      parent: null,
      createsArea: false,
      to: pathOf(pctx, existing),
    }
  }
  if (input.create === undefined) throw unknownArea(pctx, input.area)
  const parent = input.create.parent === null ? null : requireExisting(pctx, input.create.parent)
  const name = input.area.trim()
  return {
    ...base,
    existing: null,
    parent,
    createsArea: true,
    to: parent === null ? name : `${pathOf(pctx, parent)} > ${name}`,
  }
}

export async function previewPlaceDevice(
  pctx: ProviderContext,
  input: PlaceDeviceInput,
): Promise<PlaceDevicePreview> {
  const plan = await planDevice(pctx, input)
  const created = plan.createsArea ? ` It will first create the area "${input.area.trim()}".` : ''
  const cascade =
    plan.cascadesToDevices > 0
      ? ` ${plan.cascadesToDevices} device(s) belonging to it move too.`
      : ''
  const where = plan.from === null ? 'no area' : plan.from
  return {
    summary: `Move "${plan.deviceName}" from ${where} to ${plan.to}.${created}${cascade}`,
    deviceName: plan.deviceName,
    from: plan.from,
    to: plan.to,
    createsArea: plan.createsArea,
    cascadesToDevices: plan.cascadesToDevices,
  }
}

export async function placeDeviceInArea(
  pctx: ProviderContext,
  input: PlaceDeviceInput,
): ReturnType<IDeviceManagerProvider['placeDeviceInArea']> {
  const plan = await planDevice(pctx, input)
  const area =
    plan.existing ??
    (await areaActions.ensureArea(pctx, {
      name: input.area.trim(),
      parentId: plan.parent?.id ?? null,
    }))
  try {
    await areaActions.setDeviceArea(pctx, { deviceId: input.deviceId, areaId: area.id })
  } catch (err) {
    if (plan.existing !== null) throw err
    const reason = err instanceof Error ? err.message : String(err)
    pctx.host.ctx.logger.error(
      'placeDeviceInArea: the area was created, the device was not placed',
      {
        tags: { deviceId: input.deviceId },
        meta: { areaId: area.id, reason },
      },
    )
    throw new Error(
      `the area "${area.name}" was created (${area.id}) but device ${input.deviceId} was NOT placed in it (${reason}): the area exists now, so retry the placement without creating it`,
    )
  }
  return { areaId: area.id, createdArea: plan.existing === null }
}

function planArea(
  pctx: ProviderContext,
  input: PlaceAreaInput,
): { area: Area; parent: Area | null } {
  const area = requireExisting(pctx, input.area)
  const parent = input.parent === null ? null : requireExisting(pctx, input.parent)
  return { area, parent }
}

export async function previewPlaceArea(
  pctx: ProviderContext,
  input: PlaceAreaInput,
): Promise<PlaceAreaPreview> {
  const { area, parent } = planArea(pctx, input)
  // The cycle refusal belongs to `updateArea`; ask it the same question without writing.
  if (parent !== null && wouldCycle(pctx, area, parent)) {
    throw userError(
      'system.area-cycle',
      undefined,
      `[device-manager] "${parent.name}" is inside "${area.name}": it cannot become its parent`,
    )
  }
  const from = pathOf(pctx, area)
  const to = parent === null ? area.name : `${pathOf(pctx, parent)} > ${area.name}`
  return { summary: `Move the area "${area.name}" from ${from} to ${to}.`, from, to }
}

function wouldCycle(pctx: ProviderContext, area: Area, parent: Area): boolean {
  let cursor: Area | null = parent
  const seen = new Set<string>()
  while (cursor !== null && !seen.has(cursor.id)) {
    if (cursor.id === area.id) return true
    seen.add(cursor.id)
    cursor = cursor.parentId === null ? null : pctx.areas.areas.get(cursor.parentId)
  }
  return false
}

export async function placeAreaUnder(
  pctx: ProviderContext,
  input: PlaceAreaInput,
): ReturnType<IDeviceManagerProvider['placeAreaUnder']> {
  const { area, parent } = planArea(pctx, input)
  return areaActions.updateArea(pctx, { id: area.id, patch: { parentId: parent?.id ?? null } })
}
