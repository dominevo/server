/**
 * What a tile is told. Plain data only: a tile is given words already translated and values already
 * read, holds no device and asks nothing of the hub. What a person does comes back as a callback with
 * a plain value, so the same tiles can be described by something that is not this app's code.
 */
import type { GridSize } from '../../dashboards/model/layout'

export type TileTone =
  | 'neutral'
  | 'accent'
  | 'accentDim'
  | 'success'
  | 'info'
  | 'heat'
  | 'warning'
  | 'danger'

/** `unsure`: a command was sent and nobody knows what it did. */
export type TileStatus = 'ok' | 'unknown' | 'offline' | 'running' | 'failed' | 'unsure'

export interface TileState {
  readonly status: TileStatus
  /** The person may look and may not command. */
  readonly readOnly?: boolean
  /** The value was read a while ago and could not be read again. */
  readonly stale?: boolean
  /** Nothing is done at a press: the question is asked first. */
  readonly asks?: boolean
  /** An alarm that sounds: its name and its state are said in the danger tone. */
  readonly alarmed?: boolean
  /** Words for what the drawing alone says: on its way, not answered, an old value. Read aloud. */
  readonly statusWord?: string
}

export interface TileData extends TileState {
  readonly size: GridSize
  readonly name: string
  /** The state in words. */
  readonly line: string
  /** A key of the icon catalogue, as the hub sends it. */
  readonly icon: string
  readonly tone: TileTone
}

export type TileAsk =
  | { readonly kind: 'press' }
  | { readonly kind: 'choose'; readonly id: string }
  | { readonly kind: 'step'; readonly by: -1 | 1 }

export interface TileActions {
  /** The main command of the tile. */
  readonly onPress?: () => void
  /** Opens what is behind the tile. It commands nothing, so it stays where nothing may be commanded. */
  readonly onLongPress?: () => void
  /** What the long press is called, for a screen reader, which is offered it as an action. */
  readonly openLabel?: string
  readonly onAsk?: (ask: TileAsk) => void
  readonly onRetry?: () => void
}
