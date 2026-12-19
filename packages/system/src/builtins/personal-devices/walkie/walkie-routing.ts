import type { WalkieDeviceForm } from '@dominevo/types'
import type { WalkieWakeRoute } from './walkie-wake.js'

/** What the routing needs of a personal device: its kind and the phone a watch is paired with. */
export interface WalkieRoutingDevice {
  readonly kind: string
  readonly pairedWith: number | null
}

export type WalkieDeviceLookup = (deviceId: number) => WalkieRoutingDevice | null

/** The form a device has on the walkie plane. */
export function walkieFormOf(kind: string): WalkieDeviceForm {
  return kind === 'watch' ? 'watch' : 'phone'
}

/**
 * Whose push registration reaches a device: a phone's own, a watch's through the phone it is
 * paired with. An unknown device, or a watch with no phone, has no route (`no-transport`).
 */
export function walkieRouteOf(
  lookup: WalkieDeviceLookup,
  deviceId: number,
): WalkieWakeRoute | null {
  const device = lookup(deviceId)
  if (device === null) return null
  if (walkieFormOf(device.kind) === 'phone') return { form: 'phone', registrationDeviceId: deviceId }
  return device.pairedWith === null
    ? null
    : { form: 'watch', registrationDeviceId: device.pairedWith }
}

export interface WalkieDndReader {
  isDnd(deviceId: number): boolean
  /** Whether the device itself ever set its do-not-disturb (either way). */
  hasOwn(deviceId: number): boolean
}

/**
 * A device's effective do-not-disturb. The setting is stored per device; a watch that never set
 * its own follows the phone it is paired with, so an owner in DND is not rung on the wrist.
 */
export function walkieEffectiveDnd(
  lookup: WalkieDeviceLookup,
  dnd: WalkieDndReader,
  deviceId: number,
): boolean {
  if (dnd.hasOwn(deviceId)) return dnd.isDnd(deviceId)
  const device = lookup(deviceId)
  if (device === null || walkieFormOf(device.kind) !== 'watch' || device.pairedWith === null) {
    return dnd.isDnd(deviceId)
  }
  return dnd.isDnd(device.pairedWith)
}
