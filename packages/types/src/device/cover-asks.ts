import { DeviceRole } from './device-type.js'

/**
 * The covers a person walks or drives through (planning#1422): a movement started by mistake, or
 * from away, opens a way in or closes on somebody. On a device page and in a list every movement of
 * one asks first; Stop never does. A dashboard tile has its own rule (`TILE_CONFIRMS`): no door there.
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
