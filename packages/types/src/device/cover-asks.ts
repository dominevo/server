import { DeviceRole } from './device-type.js'

/**
 * The covers a person walks or drives through (planning#1422): a movement started by mistake, or
 * from away, opens a way in or closes on somebody. On a device page and in a list every movement of
 * one asks first; Stop never does. A tile, its row and the widget design the hub projects have their
 * own rule (`tile/tile-look.ts`, `tile/tile-confirm.ts`): there a garage and a gate ask, a door does
 * not yet. What an app builds by itself from a tile is the app's own to ask.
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
