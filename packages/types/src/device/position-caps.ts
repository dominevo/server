/**
 * The capabilities that say where a device was (D1250): `location`, and `presence`, whose states
 * are the names of the places. The one list: whoever keeps, shares or withholds a reading asks it.
 */
import { locationCapability } from '../capabilities/location.cap.js'
import { presenceCapability } from '../capabilities/presence.cap.js'

export const POSITION_CAPS: readonly string[] = [locationCapability.name, presenceCapability.name]

export function isPositionCap(capName: string): boolean {
  return POSITION_CAPS.includes(capName)
}
