/** A house without a container, as `deviceTiles.listSections` answers: every device goes by its own name. */
import type { TileSections } from '@dominevo/types'

export const NO_CONTAINERS: TileSections = {
  cameras: [],
  devices: [],
  locations: [],
  containers: [],
}
