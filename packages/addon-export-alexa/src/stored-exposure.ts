/**
 * The exposure a skill STORES, edited without its runtime: a disabled skill has
 * no runtime but still names devices, so a re-point or a removal reaches the
 * stored row (its next start reconciles Alexa with it).
 */
import type { SkillExportsBody } from './skill-records.js'

export type StoredDevices = SkillExportsBody['devices']

/** The exposure without `deviceId`. */
export function withoutStoredDevice(devices: StoredDevices, deviceId: number): StoredDevices {
  return devices.filter((entry) => entry.deviceId !== deviceId)
}

/**
 * `from` becomes `to`. A skill already exposing `to` just drops `from`
 * (`merged`), so a device is never exposed twice.
 */
export function movedStoredDevice(
  devices: StoredDevices,
  from: number,
  to: number,
): { readonly devices: StoredDevices; readonly merged: boolean } {
  const merged = devices.some((entry) => entry.deviceId === to)
  return {
    merged,
    devices: merged
      ? withoutStoredDevice(devices, from)
      : devices.map((entry) => (entry.deviceId === from ? { ...entry, deviceId: to } : entry)),
  }
}
