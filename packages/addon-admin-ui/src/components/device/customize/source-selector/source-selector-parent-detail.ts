/**
 * Customize rows and the picker beside them share one label. The picker's
 * primary line is `DeviceName`; this is the same string for a card that
 * already holds the fleet.
 */
import {
  deviceNameNouns,
  indexDeviceNames,
  resolveDeviceLabel,
  type DeviceNameFields,
  type DeviceNameNouns,
} from '@dominevo/ui-library'

export interface DeviceNameSource {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly stableId: string
  readonly parentDeviceId?: number | null
  readonly location?: string | null
  readonly role?: string | null
  readonly primaryChildEntityId?: string | null
  readonly primaryChildPreference?: readonly string[] | null
}

export function candidateFields(entry: DeviceNameSource): DeviceNameFields {
  return {
    id: entry.id,
    name: entry.name,
    type: entry.type,
    stableId: entry.stableId,
    parentDeviceId: entry.parentDeviceId ?? null,
    ...(entry.location !== undefined && entry.location !== null
      ? { location: entry.location }
      : {}),
    ...(entry.role !== undefined && entry.role !== null ? { role: entry.role } : {}),
    ...(entry.primaryChildEntityId !== undefined && entry.primaryChildEntityId !== null
      ? { primaryChildEntityId: entry.primaryChildEntityId }
      : {}),
    ...(entry.primaryChildPreference !== undefined && entry.primaryChildPreference !== null
      ? { primaryChildPreference: entry.primaryChildPreference }
      : {}),
  }
}

export function sourceRowLabel(
  device: DeviceNameFields,
  fleet: readonly DeviceNameFields[],
  nouns: DeviceNameNouns = deviceNameNouns('en'),
): string {
  return resolveDeviceLabel(device, 'compact', indexDeviceNames(fleet), nouns)
}
