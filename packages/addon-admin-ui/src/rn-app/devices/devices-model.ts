/**
 * devices-model — what the Devices screens derive from the hub's answers, pure: a device's status, the
 * parent/child shape, the filter options and which rows a search and a set of filters leave.
 *
 * A device "has children" when another device names it as its parent. Nothing here asks what TYPE a
 * device is to decide that: the hierarchy is the `parentDeviceId` the hub sent.
 */
import type { DeviceNodes, DeviceRow, NodeNames } from './devices-schemas.js'

/** `disabled` is an operator's choice and wins: a switched-off device is never reported as offline. */
export type DeviceStatus = 'online' | 'offline' | 'disabled'
export const DEVICE_STATUSES: readonly DeviceStatus[] = ['online', 'offline', 'disabled']

export function deviceStatus(device: Pick<DeviceRow, 'disabled' | 'online'>): DeviceStatus {
  if (device.disabled) return 'disabled'
  return device.online ? 'online' : 'offline'
}

/** `heat-pump` as `Heat pump`: the hub's type id, readable. */
export function kindLabel(type: string): string {
  const words = type.replace(/[-_]+/g, ' ').trim()
  return words === '' ? type : `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

export function byName(a: DeviceRow, b: DeviceRow): number {
  return a.name.localeCompare(b.name) || a.id - b.id
}

/** The children of every device that has some, sorted by name. */
export function childrenByParent(
  devices: readonly DeviceRow[],
): ReadonlyMap<number, readonly DeviceRow[]> {
  const out = new Map<number, DeviceRow[]>()
  for (const device of devices) {
    if (device.parentDeviceId === null) continue
    out.set(device.parentDeviceId, [...(out.get(device.parentDeviceId) ?? []), device])
  }
  for (const [id, children] of out) out.set(id, [...children].sort(byName))
  return out
}

/** The devices the list opens with: those with no parent, or whose parent the hub did not list. */
export function topLevelDevices(devices: readonly DeviceRow[]): readonly DeviceRow[] {
  const ids = new Set(devices.map((d) => d.id))
  return devices.filter((d) => d.parentDeviceId === null || !ids.has(d.parentDeviceId)).sort(byName)
}

/** A node's name, or its id when the directory has not named it. */
export function nodeLabel(nodeId: string, names: NodeNames | null): string {
  return names?.get(nodeId) ?? nodeId
}

/** The names of the nodes serving a device; `null` while the bindings are not known. */
export function deviceNodeLabels(
  deviceId: number,
  nodes: DeviceNodes | null,
  names: NodeNames | null,
): readonly string[] | null {
  if (nodes === null) return null
  return (nodes.get(deviceId) ?? []).map((id) => nodeLabel(id, names))
}

export interface DeviceFilters {
  readonly query: string
  readonly kinds: readonly string[]
  readonly statuses: readonly string[]
  readonly nodeIds: readonly string[]
}

export const NO_FILTERS: DeviceFilters = {
  query: '',
  kinds: [],
  statuses: [],
  nodeIds: [],
}

export function filtersActive(filters: DeviceFilters): boolean {
  return (
    filters.query.trim() !== '' ||
    filters.kinds.length > 0 ||
    filters.statuses.length > 0 ||
    filters.nodeIds.length > 0
  )
}

/** "Does this text contain the query": the host's own matcher, handed in so this file stays pure. */
export type TextMatcher = (text: string, query: string) => boolean

function searchText(device: DeviceRow): string {
  return [device.name, device.alias, device.location, device.addonId, String(device.id)]
    .filter((part): part is string => part !== null)
    .join(' ')
}

/**
 * The rows a search and the filters leave, sorted by name. A node filter is not applied while the
 * bindings are unknown (`nodes` `null`): not-yet-known must not hide every device.
 */
export function filterDevices(
  devices: readonly DeviceRow[],
  filters: DeviceFilters,
  nodes: DeviceNodes | null,
  matches: TextMatcher,
): readonly DeviceRow[] {
  const query = filters.query.trim()
  return devices
    .filter((device) => {
      if (query !== '' && !matches(searchText(device), query)) return false
      if (filters.kinds.length > 0 && !filters.kinds.includes(device.type)) return false
      if (filters.statuses.length > 0 && !filters.statuses.includes(deviceStatus(device)))
        return false
      if (filters.nodeIds.length > 0 && nodes !== null) {
        const serving = nodes.get(device.id) ?? []
        if (!filters.nodeIds.some((id) => serving.includes(id))) return false
      }
      return true
    })
    .sort(byName)
}

export interface FilterOption {
  readonly id: string
  readonly label: string
}

/** The kinds present in the list, by label. */
export function kindOptions(devices: readonly DeviceRow[]): readonly FilterOption[] {
  return [...new Set(devices.map((d) => d.type))]
    .map((type) => ({ id: type, label: kindLabel(type) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** The statuses present in the list, in the vocabulary's order. */
export function statusesPresent(devices: readonly DeviceRow[]): readonly DeviceStatus[] {
  const present = new Set(devices.map(deviceStatus))
  return DEVICE_STATUSES.filter((status) => present.has(status))
}

/** The nodes that serve at least one listed device, by label; empty while the bindings are unknown. */
export function nodeOptions(
  devices: readonly DeviceRow[],
  nodes: DeviceNodes | null,
  names: NodeNames | null,
): readonly FilterOption[] {
  if (nodes === null) return []
  const ids = new Set(devices.flatMap((d) => nodes.get(d.id) ?? []))
  return [...ids]
    .map((id) => ({ id, label: nodeLabel(id, names) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
