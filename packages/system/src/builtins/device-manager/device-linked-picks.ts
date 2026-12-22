/**
 * An assistant links devices to ONE camera by explicit id (planning#1455). It adds and removes
 * picks on the SAME list the camera's page edits — `writeLinkedDevices`, the one gate of the
 * `linked-devices` slot — so there is no second store and no second rule.
 *
 * D356: only what was picked is linked. A container is refused with its linkable children named,
 * never expanded, and nothing is linked because it shares a location.
 */
import {
  DeviceType,
  isPickable,
  type IDeviceManagerProvider,
  type LinkDevicesInput,
  type LinkDevicesPreview,
} from '@dominevo/types'
import { pickedFrom, writeLinkedDevices } from './device-extension-linked-slot.js'
import {
  linkedDevicesStamp,
  parseLinkedDevicesConfig,
  refusedLinkedPicks,
  type LinkedPickRefusal,
} from './device-linked-devices.js'
import type { ProviderContext } from './device-provider-context.js'

interface LinkPlan {
  readonly cameraName: string
  readonly current: readonly number[]
  readonly stamp: number
  readonly adds: readonly { deviceId: number; name: string }[]
  readonly removes: readonly { deviceId: number; name: string }[]
  readonly alreadyLinked: readonly number[]
  readonly notLinked: readonly number[]
}

async function linkableChildren(pctx: ProviderContext, containerId: number): Promise<string[]> {
  const byParent = await pctx.metaStore.rows.listByParentMany([containerId])
  const children = byParent.get(containerId) ?? []
  const fleet = pickedFrom(new Map(children.map((row) => [row.meta.id, row])), pctx.host)
  return [...fleet]
    .filter(([, device]) => isPickable(device))
    .map(([id, device]) => `${device.name} (${id})`)
}

async function describeRefusal(pctx: ProviderContext, refusal: LinkedPickRefusal): Promise<string> {
  const id = refusal.deviceId
  if (refusal.reason === 'self') return `${id} is the camera itself`
  if (refusal.reason === 'unknown') return `${id} is not a device`
  if (refusal.reason === 'diagnostic-only') {
    return `${id} only reports on itself (battery, link) — nothing to link`
  }
  const children = await linkableChildren(pctx, id)
  const listed = children.length > 0 ? children.join(', ') : 'none'
  return `${id} is a container — pick its children instead. Linkable children: ${listed}`
}

async function planLinks(pctx: ProviderContext, input: LinkDevicesInput): Promise<LinkPlan> {
  const camera = await pctx.metaStore.rows.get(input.cameraId)
  if (camera === null) throw new Error(`[device-manager] unknown device id=${input.cameraId}`)
  if (camera.meta.type !== DeviceType.Camera) {
    throw new Error(
      `[device-manager] device ${input.cameraId} is not a camera: only a camera has linked devices`,
    )
  }
  const add = [...new Set(input.add ?? [])]
  const remove = [...new Set(input.remove ?? [])]
  const blob = await pctx.settings.readDeviceStore(input.cameraId)
  const current = parseLinkedDevicesConfig(blob).manualIds
  const rows = await pctx.metaStore.rows.getMany([...add, ...remove])
  const refused = refusedLinkedPicks({
    selfId: input.cameraId,
    picked: add,
    persisted: current,
    fleet: pickedFrom(rows, pctx.host),
  })
  if (refused.length > 0) {
    const reasons = await Promise.all(refused.map((r) => describeRefusal(pctx, r)))
    throw new Error(`linked-devices on ${input.cameraId}: refused — ${reasons.join('; ')}`)
  }
  const named = (id: number) => ({ deviceId: id, name: rows.get(id)?.meta.name ?? String(id) })
  const alreadyLinked = add.filter((id) => current.includes(id))
  const notLinked = remove.filter((id) => !current.includes(id))
  const adds = add.filter((id) => !current.includes(id)).map(named)
  const removes = remove.filter((id) => current.includes(id)).map(named)
  if (adds.length === 0 && removes.length === 0) {
    throw new Error(
      `linked-devices on ${input.cameraId}: nothing to change — already linked: ` +
        `${alreadyLinked.join(', ') || 'none'}; not linked: ${notLinked.join(', ') || 'none'}`,
    )
  }
  return {
    cameraName: camera.meta.name,
    current,
    stamp: linkedDevicesStamp(blob),
    adds,
    removes,
    alreadyLinked,
    notLinked,
  }
}

function listed(items: readonly { name: string }[]): string {
  return items.map((i) => `"${i.name}"`).join(', ')
}

export async function previewLinkDevices(
  pctx: ProviderContext,
  input: LinkDevicesInput,
): Promise<LinkDevicesPreview> {
  const plan = await planLinks(pctx, input)
  const parts: string[] = []
  if (plan.adds.length > 0) parts.push(`link ${listed(plan.adds)}`)
  if (plan.removes.length > 0) parts.push(`unlink ${listed(plan.removes)}`)
  return {
    summary: `On "${plan.cameraName}": ${parts.join(' and ')}.`,
    cameraName: plan.cameraName,
    adds: [...plan.adds],
    removes: [...plan.removes],
    alreadyLinked: [...plan.alreadyLinked],
    notLinked: [...plan.notLinked],
  }
}

export async function linkDevices(
  pctx: ProviderContext,
  input: LinkDevicesInput,
): ReturnType<IDeviceManagerProvider['linkDevices']> {
  const plan = await planLinks(pctx, input)
  const dropped = new Set(plan.removes.map((r) => r.deviceId))
  const deviceIds = [
    ...new Set([
      ...plan.current.filter((id) => !dropped.has(id)),
      ...plan.adds.map((a) => a.deviceId),
    ]),
  ]
  await writeLinkedDevices(pctx, input.cameraId, { slot: 'linked-devices', deviceIds }, plan.stamp)
  return { linkedDeviceIds: deviceIds }
}
