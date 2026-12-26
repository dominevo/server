import { DeviceRole } from './device-type.js'

/**
 * The covers a person walks or drives through (planning#1422): a movement started by mistake, or
 * from away, opens a way in or closes on somebody. Every movement of one asks first; Stop never does.
 */
const ASKS_BEFORE_MOVING: ReadonlySet<string> = new Set([
  DeviceRole.CoverGarage,
  DeviceRole.CoverGate,
  DeviceRole.CoverDoor,
])

/** Whether a cover of this role asks before it opens, closes, takes a position or tilts. */
export function coverAsksBeforeMoving(role: string | null): boolean {
  return role !== null && ASKS_BEFORE_MOVING.has(role)
}
