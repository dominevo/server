/** A widget as the plain data of one tile. No React: what a tile is told, and which tile. */
import type { RoomDevice } from '../../dashboards/model/room-tiles'
import type { AlarmTileData } from '../tiles/AlarmTile'
import type { BaseTileData } from '../tiles/BaseTile'
import type { BlindsTileData } from '../tiles/BlindsTile'
import type { CameraTileData } from '../tiles/CameraTile'
import type { ClimateTileData } from '../tiles/ClimateTile'
import type { ControlClimateData } from '../tiles/ControlClimateTile'
import type { ControlTileData } from '../tiles/ControlTile'
import type { LightsTileData } from '../tiles/LightsTile'
import type { LockTileData } from '../tiles/LockTile'
import type { MediaTileData } from '../tiles/MediaTile'
import type { QuickTileData } from '../tiles/QuickTile'
import type { RemoteTileData } from '../tiles/RemoteTile'
import type { RoomTileData } from '../tiles/RoomTile'
import type { SliderTileData } from '../tiles/SliderTile'
import type { ValueTileData } from '../tiles/ValueTile'

/** The lights of a room under one button and one bar: what is drawn, and the lights it is of. */
export interface LightsControlDrawn {
  readonly kind: 'lights-control'
  readonly data: ControlTileData
  readonly lamps: readonly RoomDevice[]
  /** What the list of the lights one by one is called. */
  readonly title: string
  /** What the one brightness is called where it is sent. */
  readonly levelLabel: string
}

export type Drawn =
  | { readonly kind: 'base'; readonly data: BaseTileData }
  | { readonly kind: 'lock'; readonly data: LockTileData }
  | { readonly kind: 'slider'; readonly data: SliderTileData }
  | { readonly kind: 'value'; readonly data: ValueTileData }
  | { readonly kind: 'climate'; readonly data: ClimateTileData }
  | { readonly kind: 'blinds'; readonly data: BlindsTileData }
  | { readonly kind: 'control'; readonly data: ControlTileData }
  | { readonly kind: 'control-climate'; readonly data: ControlClimateData }
  | { readonly kind: 'lights'; readonly data: LightsTileData }
  | LightsControlDrawn
  | { readonly kind: 'room'; readonly data: RoomTileData }
  | { readonly kind: 'alarm'; readonly data: AlarmTileData }
  | { readonly kind: 'media'; readonly data: MediaTileData }
  | { readonly kind: 'remote'; readonly data: RemoteTileData }
  | { readonly kind: 'quick'; readonly data: QuickTileData }
  | { readonly kind: 'camera'; readonly data: CameraTileData }
