/**
 * devices-schemas — the Devices section's own declaration of the hub answers it reads, and their
 * parsers, pure. Each parser keeps only what a screen shows. A field the hub may omit is `null` here:
 * absence is "not known", never `false` or an empty string.
 */
import { bool, isRecord, listOf, num, str, type Parser } from '../shared/parse.js'

/** One row of `deviceManager.listAll` (slim projection). */
export interface DeviceRow {
  readonly id: number
  readonly stableId: string
  /** The addon that owns the device: its provider. */
  readonly addonId: string
  /** The device type as the hub names it (`camera`, `heat-pump`). */
  readonly type: string
  readonly name: string
  readonly alias: string | null
  readonly location: string | null
  readonly integrationId: string | null
  readonly disabled: boolean
  readonly online: boolean
  readonly isCamera: boolean
  readonly parentDeviceId: number | null
}

function parseDevice(raw: unknown): DeviceRow | null {
  if (!isRecord(raw)) return null
  const id = num(raw.id)
  const stableId = str(raw.stableId)
  const addonId = str(raw.addonId)
  const type = str(raw.type)
  const name = str(raw.name)
  const disabled = bool(raw.disabled)
  const online = bool(raw.online)
  if (id === null || stableId === null || addonId === null || type === null || name === null)
    return null
  if (disabled === null || online === null) return null
  return {
    id,
    stableId,
    addonId,
    type,
    name,
    alias: str(raw.alias),
    location: str(raw.location),
    integrationId: str(raw.integrationId),
    disabled,
    online,
    isCamera: raw.isCamera === true,
    parentDeviceId: num(raw.parentDeviceId),
  }
}

export const parseDevices: Parser<readonly DeviceRow[]> = listOf(parseDevice)

/** The nodes that provide a device's capabilities, by device id (`deviceManager.getAllBindings`). */
export type DeviceNodes = ReadonlyMap<number, readonly string[]>

function parseBindingNodes(
  raw: unknown,
): { readonly deviceId: number; readonly nodeIds: readonly string[] } | null {
  if (!isRecord(raw)) return null
  const deviceId = num(raw.deviceId)
  if (deviceId === null || !Array.isArray(raw.entries)) return null
  const nodeIds = new Set<string>()
  for (const entry of raw.entries) {
    const nodeId = isRecord(entry) ? str(entry.providerNodeId) : null
    if (nodeId === null) return null
    nodeIds.add(nodeId)
  }
  return { deviceId, nodeIds: [...nodeIds].sort() }
}

export const parseDeviceNodes: Parser<DeviceNodes> = (raw) => {
  const rows = listOf(parseBindingNodes)(raw)
  return rows === null ? null : new Map(rows.map((row) => [row.deviceId, row.nodeIds]))
}

/** Node names by id, from `nodes.directory`. */
export type NodeNames = ReadonlyMap<string, string>

export const parseNodeNames: Parser<NodeNames> = (raw) => {
  if (!isRecord(raw) || !Array.isArray(raw.nodes)) return null
  const names = new Map<string, string>()
  for (const node of raw.nodes) {
    const id = isRecord(node) ? str(node.id) : null
    const name = isRecord(node) ? str(node.name) : null
    if (id === null || name === null) return null
    names.set(id, name)
  }
  return names
}

/** One device the operator linked to this one (`deviceManager.getLinkedDevices`). */
export interface LinkedDevice {
  readonly deviceId: number
  readonly name: string
  readonly location: string | null
}

function parseLinkedDevice(raw: unknown): LinkedDevice | null {
  if (!isRecord(raw)) return null
  const deviceId = num(raw.deviceId)
  const name = str(raw.name)
  if (deviceId === null || name === null) return null
  return { deviceId, name, location: str(raw.location) }
}

export const parseLinkedDevices: Parser<readonly LinkedDevice[]> = (raw) =>
  isRecord(raw) ? listOf(parseLinkedDevice)(raw.devices) : null

/**
 * One function switch of a camera (`pipelineOrchestrator.getCameraSwitches`). The switch stores
 * nothing: the hub reads and writes the authority that owns the function, and sends the label and the
 * cost of switching it off with the row.
 */
export interface CameraSwitch {
  readonly id: string
  readonly label: string
  readonly costWhenOff: string
  readonly available: boolean
  /** Why it cannot be switched, as the hub names it; `null` when available or unexplained. */
  readonly unavailableReason: string | null
  readonly enabled: boolean
}

function parseCameraSwitch(raw: unknown): CameraSwitch | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const label = str(raw.label)
  const available = bool(raw.available)
  const enabled = bool(raw.enabled)
  if (id === null || label === null || available === null || enabled === null) return null
  return {
    id,
    label,
    costWhenOff: str(raw.costWhenOff) ?? '',
    available,
    unavailableReason: str(raw.unavailableReason),
    enabled,
  }
}

export const parseCameraSwitches: Parser<readonly CameraSwitch[]> = (raw) =>
  isRecord(raw) ? listOf(parseCameraSwitch)(raw.switches) : null
