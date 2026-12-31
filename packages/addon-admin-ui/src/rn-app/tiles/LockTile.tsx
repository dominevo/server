/** A lock, a door, a gate: it never acts at a press, it asks. */
import type { ReactElement } from 'react'
import { BaseTile, type BaseTileData } from './BaseTile'
import type { TileActions } from './types'

export type LockTileData = Omit<BaseTileData, 'asks'>

interface LockTileProps
  extends Pick<TileActions, 'onAsk' | 'onLongPress' | 'openLabel' | 'onRetry'> {
  readonly data: LockTileData
}

export function LockTile({ data, ...actions }: LockTileProps): ReactElement {
  return <BaseTile data={{ ...data, asks: true }} {...actions} />
}
