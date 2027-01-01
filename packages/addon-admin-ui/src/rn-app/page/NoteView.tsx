/**
 * The tile that stands for what a widget could not draw. It commands nothing: a press reads again or
 * opens, so it stays where nothing may be commanded.
 */
import type { ReactElement } from 'react'
import type { Drawn } from '../map/drawn'
import { BaseTile } from '../tiles/BaseTile'
import { TileView } from './TileView'

export interface NoteViewProps {
  readonly drawn: Drawn
  readonly onPress?: (() => void) | undefined
}

export function NoteView({ drawn, onPress }: NoteViewProps): ReactElement {
  if (drawn.kind !== 'base') return <TileView drawn={drawn} handlers={{ onPress }} />
  return <BaseTile data={drawn.data} opens onPress={onPress} />
}
