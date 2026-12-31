/** A widget as the plain data of one tile. No React: what a tile is told, and which tile. */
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
  | { readonly kind: 'room'; readonly data: RoomTileData }
  | { readonly kind: 'alarm'; readonly data: AlarmTileData }
  | { readonly kind: 'media'; readonly data: MediaTileData }
  | { readonly kind: 'remote'; readonly data: RemoteTileData }
  | { readonly kind: 'quick'; readonly data: QuickTileData }
  | { readonly kind: 'camera'; readonly data: CameraTileData }
