/** A player: what it plays and the buttons of its transport. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import { pressesOf } from '../../dashboards/model/large-form'
import { playingWords } from '../../dashboards/model/playing-words'
import type { MediaButtonData } from '../tiles/MediaTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

const TRANSPORT = ['skip-back', 'pause', 'play', 'skip-forward']

export function transportOf(tile: DeviceTile): readonly MediaButtonData[] {
  return pressesOf(tile)
    .flatMap((part) => (part.type === 'action' ? [part] : []))
    .filter((part) => TRANSPORT.includes(part.icon))
    .map((part) => ({ id: part.icon, icon: part.icon, label: part.label.text }))
    .sort((a, b) => TRANSPORT.indexOf(a.id) - TRANSPORT.indexOf(b.id))
}

export function mediaTile(
  context: MapContext,
  tile: DeviceTile,
  playing: NowPlayingView | null,
): Drawn {
  const { title, under } = playingWords(playing, nameOf(context, tile), false)
  // The hub names a screen for every player: where music plays it is not one to look at.
  const music = playing !== null && context.widget.look?.icon === undefined && tile.icon === 'tv'
  return {
    kind: 'media',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 1),
      name: title,
      line: under === '' ? lineOf(context, { ...tile, value: null }) : under,
      icon: music ? 'music' : iconOf(context, tile),
      tone: toneOfTile(context, tile),
      ...(playing?.artworkUrl != null && { coverUri: playing.artworkUrl }),
      buttons: transportOf(tile),
    },
  }
}
