/** A player in the control style: its transport, and its volume where there is room for it. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import { pressesOf, stepperOf } from '../../dashboards/model/large-form'
import { playingWords } from '../../dashboards/model/playing-words'
import { pressAsks } from '../commands/offered'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { transportOf } from './media'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

const WIDE = 4

export function playerControl(
  context: MapContext,
  tile: DeviceTile,
  playing: NowPlayingView | null,
): Drawn | null {
  const { w, h } = context.size
  if (w < 2) return null
  // Previous, play or pause, next: in this order, whatever order the hub offers them in.
  const order = transportOf(tile).map(({ id }) => id)
  const parts = order.flatMap((icon) =>
    pressesOf(tile).filter((part) => part.type === 'action' && part.icon === icon),
  )
  const presses = pressAsks(tile, parts)
  if (presses.length === 0) return null
  const { title, under } = playingWords(playing, nameOf(context, tile), false)
  const player = nameOf(context, tile)
  const wide = w >= WIDE
  const volume = stepperOf(tile, 'level')
  const bar = volume && (wide || h > 1)
  const music = playing !== null && context.widget.look?.icon === undefined && tile.icon === 'tv'
  return {
    kind: 'control',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 2),
      name: title,
      line: title === player ? under || lineOf(context, { ...tile, value: null }) : player,
      value: wide && title !== player ? player : '',
      icon: music ? 'music' : iconOf(context, tile),
      tone: toneOfTile(context, tile),
      buttons: presses,
      bar: bar ? { value: volume.value, from: 'left', tone: 'neutral', fixed: false } : null,
      volume: wide ? { icon: 'volume-2' } : {},
    },
  }
}
