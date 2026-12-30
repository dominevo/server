/** A player: what it plays and the buttons of its transport. */
import type { DeviceTile } from '@dominevo/types'
import { pressesOf } from '../../dashboards/model/large-form'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

const TRANSPORT = ['skip-back', 'pause', 'play', 'skip-forward']

export function transportOf(tile: DeviceTile) {
  return pressesOf(tile)
    .flatMap((part) => (part.type === 'action' ? [part] : []))
    .filter((part) => TRANSPORT.includes(part.icon))
    .map((part) => ({ id: part.icon, icon: part.icon, label: part.label.text }))
    .sort((a, b) => TRANSPORT.indexOf(a.id) - TRANSPORT.indexOf(b.id))
}

export function mediaTile(context: MapContext, tile: DeviceTile): Drawn {
  return {
    kind: 'media',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 1),
      name: nameOf(context, tile),
      line: lineOf(context, { ...tile, value: null }),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      buttons: transportOf(tile),
    },
  }
}
