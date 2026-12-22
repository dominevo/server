/**
 * The slice read of the hero model (D1061).
 */
import type { HeroLayoutReader } from './hero-layout-service.js'

/** The query behind `deviceState.getCapSlice`. */
export type CapSliceQuery = (input: {
  readonly deviceId: number
  readonly capName: string
  readonly confirmed?: boolean
}) => Promise<unknown>

/**
 * The hero model is what a person LOOKS at (tiles, device detail, the action a tap resolves),
 * so it reads the EFFECTIVE slice: a commanded value the hub still holds is shown. Asking for
 * the confirmed one drew the state from before the command in the very answer of the command.
 */
export function heroSliceReader(query: CapSliceQuery): HeroLayoutReader['slice'] {
  return (deviceId, capName) => query({ deviceId, capName })
}
