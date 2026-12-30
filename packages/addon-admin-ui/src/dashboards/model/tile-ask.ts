/** What a person asks of a tile, before it is sent. Pure. */
import type { TileConfirm, TileRowCommand } from '@dominevo/types'

export interface TileAsk {
  readonly command: TileRowCommand
  /** What the button says, also the confirm button of the question. */
  readonly label: string
  /** `action`: a question no tile word names, asked in the words of the command. */
  readonly confirm?: TileConfirm | 'action' | null
  readonly needsInput?: boolean
  readonly value?: number | string
}
