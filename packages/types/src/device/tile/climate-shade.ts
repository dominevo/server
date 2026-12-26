/**
 * The colour of a climate device from its own status (planning#1639, D1275), for a card that draws the
 * `climate-control` slice and not the hero model. It asks `tileShadeOf`, so it cannot differ from the
 * tile. Offline is not the status's to say: the card knows it by itself.
 */
import type { ClimateControlStatus } from '../../capabilities/climate-control.cap.js'
import { climateTileStateOf, deriveClimateView } from '../hero/climate-view.js'
import { DeviceType } from '../device-type.js'
import { tileIdentityOf } from './tile-identity.js'
import { tileShadeOf, type TileShade } from './tile-shade.js'

export type ClimateShade = Pick<TileShade, 'tone' | 'lit'>

export function climateShadeOf(status: ClimateControlStatus, role: string | null): ClimateShade {
  const { isOff, sceneMode } = deriveClimateView(status)
  const { tone, lit } = tileShadeOf({
    identity: tileIdentityOf(DeviceType.Climate, role),
    hero: isOff ? 'off' : 'on',
    reading: { kind: 'climate', state: climateTileStateOf(status) },
    mode: sceneMode,
  })
  return { tone, lit }
}
