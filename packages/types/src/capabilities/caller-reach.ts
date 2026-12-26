/**
 * Which devices a caller may view, as the hub stamped it (planning#1644).
 *
 * A method whose rows belong to cameras but whose input names none (a gallery row by id, a search
 * over every camera) declares `callerReach`; the hub then judges the whole fleet for the very
 * credential behind the call, with its own matcher, and stamps the devices on the caller. The
 * provider asks {@link callerMayView} per row and answers a row out of reach as one that does not
 * exist.
 */
import type { CapCaller } from './capability-definition.js'

/**
 * May `caller` view the media of `deviceId`? No caller is the system itself; an administrator views
 * every device. Anybody else views the devices the hub stamped, so a caller without the stamp and a
 * row that names no device are both refused.
 */
export function callerMayView(
  caller: CapCaller | undefined,
  deviceId: number | null | undefined,
): boolean {
  if (caller === undefined || caller.isAdmin) return true
  return typeof deviceId === 'number' && caller.viewableDevices?.includes(deviceId) === true
}

/** The devices a search is limited to, or `null` when it is not limited (the system, an administrator). */
export function searchableDevices(caller: CapCaller | undefined): readonly number[] | null {
  if (caller === undefined || caller.isAdmin) return null
  return caller.viewableDevices ?? []
}
