/**
 * The device manager's side of `device-extension` (D648): the
 * `linked-devices` slot — since D655 the only editor of a camera's linked
 * devices and of their tracked-event opt-in.
 *
 * Nothing new is persisted and nothing is migrated:
 *
 *  - `list` reads `_linkedDeviceIds` with `parseLinkedDevicesConfig` — the
 *    parser `getLinkedDevices` resolves through — so the slot's value IS the
 *    operator's pick list the resolver sees; and `_linkedDeviceTrackedIds`
 *    with `parseTrackedOptIn`, the parser the resolver's
 *    `producesTrackedEvents` reads; and the devices the camera links BY
 *    STRUCTURE (`impliedSources`: tree children, a picked container's child —
 *    what the old section offered opt-in toggles for), resolved by the
 *    resolver's own function over the camera's subtree, never the fleet;
 *  - `set` writes through `applyLinkedDevicesPatch`, after refusing new picks
 *    that are never legitimate (`refusedLinkedPicks`) and a NEW opt-in for a
 *    device the camera does not link (`refusedTrackedOptIns`) — an opt-in
 *    already stored is always accepted, so a read writes back unchanged;
 *  - the picked ids are labelled and judged from ONE indexed read of the
 *    device manager's own ledger (`rows.getMany`), never a fleet listing —
 *    only `candidates`, which is the editor asking for the fleet, lists it;
 *  - `candidates` is the picker's own rule: every device but the camera, its
 *    tree children (always linked, not a pick) and containers (never a pick —
 *    their children are), with devices in the camera's location SUGGESTED and
 *    nothing saved on its own (D356).
 */
import type {
  DeviceInfo,
  ExtensionCandidate,
  ExtensionSetResult,
  ExtensionSlotSource,
  ExtensionSlotValueOf,
} from '@dominevo/types'
import {
  createDeviceExtensionProvider,
  defineExtensionSlotProvider,
  DeviceType,
  type IDeviceExtensionProvider,
  isPickable,
  isStructuralContainer,
  StaleStampError,
} from '@dominevo/types'
import {
  applyLinkedDevicesPatch,
  LINK_CANDIDATE_PROJECTION,
  type LinkCandidate,
  type LinkedPickDevice,
  LINKED_IDS_CONFIG_KEY,
  LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY,
  LINKED_NOTIFICATION_SHOWN_CONFIG_KEY,
  LINKED_TRACKED_IDS_CONFIG_KEY,
  linkedDevicesStamp,
  parseIdList,
  parseLinkedDevicesConfig,
  parseTrackedOptIn,
  refusedLinkedPicks,
  resolveLinkedDeviceIds,
} from './device-linked-devices.js'
import type { DeviceRow } from './device-row-store.js'
import type { ProviderContext } from './device-provider-context.js'
import { listAll } from './device-queries.js'

/** The routing prefix of this owner's `slotRef`s. */
export const DEVICE_MANAGER_EXTENSION_SOURCE = 'device-manager'

/** The store the slot reads and writes, named (D62). */
export const LINKED_DEVICES_AUTHORITY: string = `device-manager:${LINKED_IDS_CONFIG_KEY}`

/** The ledger fields a picked id is judged and labelled by, plus the host's cap answer. */
interface PickedDevice extends LinkedPickDevice {
  readonly name: string
}

/**
 * The picked ids' ledger fields, from ONE indexed read of the device manager's
 * own store (`rows.getMany`) — never the whole fleet to label a handful of ids.
 * An id no device has is absent from the map.
 */
export function pickedFrom(
  rows: ReadonlyMap<number, DeviceRow>,
  host: Pick<ProviderContext['host'], 'resolveHasFunctionCap' | 'resolveDeviceProbed'>,
): ReadonlyMap<number, PickedDevice> {
  const out = new Map<number, PickedDevice>()
  for (const [id, row] of rows) {
    const hasFunctionCap = host.resolveHasFunctionCap(id)
    out.set(id, {
      name: row.meta.name,
      type: row.meta.type,
      ...(hasFunctionCap !== undefined ? { hasFunctionCap } : {}),
      probed: host.resolveDeviceProbed(id),
    })
  }
  return out
}

/** What a camera's picked id is, said once for the editor. */
function sourceOf(deviceId: number, byId: ReadonlyMap<number, PickedDevice>): ExtensionSlotSource {
  const device = byId.get(deviceId)
  if (device === undefined) {
    return {
      deviceId,
      name: null,
      health: 'missing',
      detail: 'No device has this id any more — it links nothing until removed.',
    }
  }
  if (!isPickable(device)) {
    return {
      deviceId,
      name: device.name,
      health: 'unavailable',
      detail: isStructuralContainer(device)
        ? // D356: a container is never a pick. A stored one resolves to ONE child, the
          // container's main one (`expandContainer`), never to all of them.
          'A container is never a pick: only its main child is linked in its place. ' +
          'Pick the children you want instead.'
        : 'This device only reports on itself (battery, link) — nothing to link.',
    }
  }
  return { deviceId, name: device.name, health: 'ok' }
}

/** What `refusedTrackedOptIns` judges: the opt-in written, and what it may name. */
export interface TrackedOptInWrite {
  readonly tracked: readonly number[]
  /** The picks being written. */
  readonly picked: readonly number[]
  /** Linked by structure: tree children, a picked container's child. */
  readonly implied: readonly number[]
  /** The opt-in as stored before this write. */
  readonly stored: readonly number[]
}

/**
 * Which ids of a written opt-in must be refused: a NEW opt-in for a device the
 * camera does not link. An id already stored is never refused — whatever was
 * read can be written back unchanged (a stale opt-in is removed by leaving it
 * out, never by being unable to save). The written list REPLACES the stored
 * one: since D655 the editor shows every stored opt-in, so nothing it sends
 * back is written blind.
 */
export function refusedTrackedOptIns(params: TrackedOptInWrite): readonly number[] {
  const allowed = new Set([...params.picked, ...params.implied, ...params.stored])
  return params.tracked.filter((id) => !allowed.has(id))
}

/** The ids named in both "show" and "hide": a choice cannot be both. */
export function overlappingNotificationIds(
  shown: readonly number[],
  hidden: readonly number[],
): readonly number[] {
  const hide = new Set(hidden)
  return shown.filter((id) => hide.has(id))
}

/** A ledger row as the pure link resolver reads it, or null for an unknown type. */
function toLinkCandidate(row: DeviceRow): LinkCandidate | null {
  const type = Object.values(DeviceType).find((t) => t === row.meta.type)
  if (type === undefined) return null
  return {
    id: row.meta.id,
    parentDeviceId: row.meta.parentDeviceId,
    location: row.meta.location,
    type,
    stableId: row.meta.stableId,
    ...(row.meta.primaryChildEntityId !== undefined
      ? { primaryChildEntityId: row.meta.primaryChildEntityId }
      : {}),
    ...(row.meta.primaryChildPreference !== undefined
      ? { primaryChildPreference: row.meta.primaryChildPreference }
      : {}),
    ...(row.meta.role !== undefined ? { role: row.meta.role } : {}),
    name: row.meta.name,
  }
}

/** How deep a container nesting is walked — a cycle in the ledger must end. */
const MAX_CONTAINER_DEPTH = 8

/**
 * The devices the camera links BY STRUCTURE, labelled: what the resolver adds
 * beyond the picks. Computed by the resolver itself (`resolveLinkedDeviceIds`)
 * over the only rows it can reach — the picks, the camera's children, and the
 * descendants of every container among them — read level by level with ONE
 * indexed `listByParentMany` each, never the fleet.
 */
async function impliedLinks(
  pctx: ProviderContext,
  deviceId: number,
  manualIds: readonly number[],
  pickedRows: ReadonlyMap<number, DeviceRow>,
): Promise<readonly ExtensionSlotSource[]> {
  const rows = new Map<number, DeviceRow>(pickedRows)
  let parents: readonly number[] = [
    deviceId,
    ...[...pickedRows.values()].filter((r) => isStructuralContainer(r.meta)).map((r) => r.meta.id),
  ]
  const walked = new Set<number>()
  for (let depth = 0; depth < MAX_CONTAINER_DEPTH && parents.length > 0; depth++) {
    for (const id of parents) walked.add(id)
    const byParent = await pctx.metaStore.rows.listByParentMany(parents)
    const next: number[] = []
    for (const children of byParent.values()) {
      for (const child of children) {
        rows.set(child.meta.id, child)
        if (isStructuralContainer(child.meta) && !walked.has(child.meta.id)) {
          next.push(child.meta.id)
        }
      }
    }
    parents = next
  }
  const candidates = [...rows.values()].flatMap((r) => {
    const c = toLinkCandidate(r)
    return c === null ? [] : [c]
  })
  const picks = new Set(manualIds)
  return resolveLinkedDeviceIds({
    selfId: deviceId,
    config: { mode: 'manual', manualIds },
    candidates,
  })
    .filter((id) => !picks.has(id))
    .map((id) => ({
      deviceId: id,
      name: rows.get(id)?.meta.name ?? null,
      health: 'ok' as const,
    }))
}

function describeRefusal(
  deviceId: number,
  reason: 'self' | 'container' | 'diagnostic-only' | 'unknown',
): string {
  if (reason === 'self') return `${deviceId} is the camera itself`
  if (reason === 'container') return `${deviceId} is a container — pick its children`
  if (reason === 'diagnostic-only')
    return `${deviceId} only reports on itself (battery, link) — nothing to link`
  return `${deviceId} is not a device`
}

async function fleetOf(pctx: ProviderContext): Promise<ReadonlyMap<number, DeviceInfo>> {
  const all = await listAll(pctx, LINK_CANDIDATE_PROJECTION)
  return new Map(all.map((d) => [d.id, d]))
}

function candidatesFor(
  deviceId: number,
  byId: ReadonlyMap<number, DeviceInfo>,
): readonly ExtensionCandidate[] {
  const location = byId.get(deviceId)?.location ?? null
  const out: ExtensionCandidate[] = []
  for (const device of byId.values()) {
    if (device.id === deviceId) continue
    if (device.parentDeviceId === deviceId) continue
    if (!isPickable(device)) continue
    const suggested = location !== null && device.location === location
    const parent = device.parentDeviceId === null ? undefined : byId.get(device.parentDeviceId)
    out.push({
      deviceId: device.id,
      name: device.name,
      type: device.type,
      location: device.location,
      parentName: parent?.name ?? null,
      suggested,
      reason: suggested ? 'same location' : null,
    })
  }
  return out.toSorted(
    (a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name),
  )
}

/**
 * THE write of the linked-devices slot: validates the picks (never the camera itself, a
 * container, a diagnostic-only or unknown device) and the per-pick lists, then lands in
 * `applyLinkedDevicesPatch`. The slot's `set` and the assistant's narrow link method both
 * come here, so there is one gate.
 */
export async function writeLinkedDevices(
  pctx: ProviderContext,
  deviceId: number,
  value: ExtensionSlotValueOf<'linked-devices'>,
  expectedUpdatedAt: number,
): Promise<ExtensionSetResult> {
  const [pickedRows, blob] = await Promise.all([
    pctx.metaStore.rows.getMany(value.deviceIds),
    pctx.settings.readDeviceStore(deviceId),
  ])
  const byId = pickedFrom(pickedRows, pctx.host)
  const refused = refusedLinkedPicks({
    selfId: deviceId,
    picked: value.deviceIds,
    persisted: parseLinkedDevicesConfig(blob).manualIds,
    fleet: byId,
  })
  if (refused.length > 0) {
    pctx.host.ctx.logger.warn('linked-devices: write refused — nothing persisted', {
      tags: { deviceId },
      meta: { refused },
    })
    throw new Error(
      `linked-devices on ${deviceId}: refused — ` +
        refused.map((r) => describeRefusal(r.deviceId, r.reason)).join('; '),
    )
  }
  const patch: Record<string, unknown> = {
    [LINKED_IDS_CONFIG_KEY]: value.deviceIds,
  }
  // A card built before D655 / planning#1282 sends the pick list only: the
  // lists it does not carry stay as stored.
  const lists = [
    {
      key: LINKED_TRACKED_IDS_CONFIG_KEY,
      written: value.trackedDeviceIds,
      what: 'tracked events',
    },
    {
      key: LINKED_NOTIFICATION_SHOWN_CONFIG_KEY,
      written: value.notificationShownIds,
      what: 'show in notification',
    },
    {
      key: LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY,
      written: value.notificationHiddenIds,
      what: 'hide in notification',
    },
  ]
  if (lists.some((l) => l.written !== undefined)) {
    const implied = await impliedLinks(pctx, deviceId, value.deviceIds, pickedRows)
    for (const l of lists) {
      if (l.written === undefined) continue
      const notLinked = refusedTrackedOptIns({
        tracked: l.written,
        picked: value.deviceIds,
        implied: implied.map((s) => s.deviceId),
        stored: parseIdList(blob, l.key),
      })
      if (notLinked.length > 0) {
        pctx.host.ctx.logger.warn('linked-devices: write refused — nothing persisted', {
          tags: { deviceId },
          meta: { notLinked, list: l.key },
        })
        throw new Error(
          `linked-devices on ${deviceId}: refused — ${l.what} can only be set for a ` +
            `linked device, not ${notLinked.join(', ')}`,
        )
      }
      patch[l.key] = [...new Set(l.written)]
    }
    const both = overlappingNotificationIds(
      value.notificationShownIds ?? parseIdList(blob, LINKED_NOTIFICATION_SHOWN_CONFIG_KEY),
      value.notificationHiddenIds ?? parseIdList(blob, LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY),
    )
    if (both.length > 0) {
      pctx.host.ctx.logger.warn('linked-devices: write refused — nothing persisted', {
        tags: { deviceId },
        meta: { shownAndHidden: both },
      })
      throw new Error(
        `linked-devices on ${deviceId}: refused — ${both.join(', ')} cannot be both shown and ` +
          'hidden in the notification',
      )
    }
  }
  const saved = await applyLinkedDevicesPatch(pctx, deviceId, patch, expectedUpdatedAt)
  return { applied: true, reload: 'none', updatedAt: saved.updatedAt }
}

/** Build the `device-extension` provider the device manager registers. */
export function createDeviceManagerExtensionProvider(
  pctx: ProviderContext,
): IDeviceExtensionProvider {
  const linked = defineExtensionSlotProvider('linked-devices', {
    list: async (deviceId) => {
      const blob = await pctx.settings.readDeviceStore(deviceId)
      const { manualIds } = parseLinkedDevicesConfig(blob)
      const pickedRows = await pctx.metaStore.rows.getMany(manualIds)
      const byId = pickedFrom(pickedRows, pctx.host)
      const implied = await impliedLinks(pctx, deviceId, manualIds, pickedRows)
      return {
        authority: LINKED_DEVICES_AUTHORITY,
        activation: null,
        updatedAt: linkedDevicesStamp(blob),
        value: {
          slot: 'linked-devices',
          deviceIds: [...manualIds],
          trackedDeviceIds: [...parseTrackedOptIn(blob)],
          notificationShownIds: [...parseIdList(blob, LINKED_NOTIFICATION_SHOWN_CONFIG_KEY)],
          notificationHiddenIds: [...parseIdList(blob, LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY)],
        },
        sources: manualIds.map((id) => sourceOf(id, byId)),
        ...(implied.length > 0 ? { impliedSources: implied } : {}),
      }
    },
    set: async (deviceId, value, expectedUpdatedAt) => {
      try {
        return await writeLinkedDevices(pctx, deviceId, value, expectedUpdatedAt)
      } catch (err: unknown) {
        if (err instanceof StaleStampError) {
          pctx.host.ctx.logger.warn('linked-devices: write refused — changed since read', {
            tags: { deviceId },
            meta: { stored: err.stored, expected: err.expected },
          })
        }
        throw err
      }
    },
    candidates: async (deviceId) => candidatesFor(deviceId, await fleetOf(pctx)),
  })

  return createDeviceExtensionProvider({
    source: DEVICE_MANAGER_EXTENSION_SOURCE,
    label: 'Device manager',
    slots: [linked],
    // Local: the device manager OWNS the ledger this reads (R6).
    hostTypeOf: async (deviceId) =>
      (await pctx.metaStore.resolvePersistedById(deviceId))?.meta.type ?? null,
    logger: pctx.host.ctx.logger,
  })
}
