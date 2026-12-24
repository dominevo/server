/**
 * What a person reaches ON THEIR OWN, for the dashboard writes (planning#765).
 *
 * The answer is the hub's: `server/backend` publishes a function over its own `authorize` and its
 * live device mirror into this process slot, the way the FeaturePolicy is published. Nothing here
 * derives a second answer. An empty slot is an error for a write that names a device, never "all".
 */
import type { UserScope } from '@dominevo/types'

/** A person as their stored row is NOW. */
export interface DashboardPerson {
  readonly userId: string
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

/**
 * `unknown` = the hub does not know the device: its mirror is cold, or the device was just added.
 * It must never pass for `hidden` (D315): what is hidden is refused, or dropped from a copy.
 */
export type DeviceSight = 'seen' | 'hidden' | 'unknown'

/** One person's own reach, per right a widget can open. Never the reach a dashboard derives. */
export interface PersonDeviceReach {
  readonly sight: (deviceId: number) => DeviceSight
  readonly mayCommand: (deviceId: number) => boolean
  /** Snapshots and live view. */
  readonly mayWatch: (deviceId: number) => boolean
  /** The device's recorded series. */
  readonly mayChart: (deviceId: number) => boolean
}

export type PersonDeviceReachOf = (person: DashboardPerson) => PersonDeviceReach

let slot: PersonDeviceReachOf | null = null

export function publishPersonDeviceReach(reachOf: PersonDeviceReachOf): void {
  slot = reachOf
}

export function clearPersonDeviceReach(reachOf: PersonDeviceReachOf): void {
  if (slot === reachOf) slot = null
}

/** `null` until the hub published it: the caller must refuse. */
export function getPersonDeviceReach(): PersonDeviceReachOf | null {
  return slot
}
