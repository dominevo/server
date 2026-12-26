import { DeviceType } from './device-type.js'
import { tileIdentityOf } from './tile/tile-identity.js'
import { tileGuarded } from './tile/tile-sources.js'

/**
 * Whether a cover of this device role asks before it opens, closes, takes a position or tilts: a
 * garage, a gate or a motorised door (planning#1422). A movement started by mistake, or from away,
 * opens a way in or closes on somebody. Stop never asks. The roles are the tile's one list
 * (`TILE_GUARDED_COVER_ROLES`), so a device page, a list, a tile and a widget cannot disagree.
 */
export function coverAsksBeforeMoving(role: string | null): boolean {
  return tileGuarded(tileIdentityOf(DeviceType.Cover, role))
}
