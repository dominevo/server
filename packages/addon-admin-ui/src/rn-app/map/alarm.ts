/** An alarm panel: its modes where the tile has the room. It asks before it does anything. */
import type { DeviceTile } from '@dominevo/types'
import { secondaryOf } from '../../dashboards/model/large-form'
import { modeAsk } from '../commands/offered'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { baseTile } from './plain'
import { lineOf, nameOf, tileState } from './state'

export function alarmTile(context: MapContext, tile: DeviceTile): Drawn {
  const modes = secondaryOf(tile, 'modes')
  const { w, h } = context.size
  if (!modes || w < 4 || h < 2) return locked(context, tile)
  const { asks: _asks, ...state } = tileState(context, tile)
  return {
    kind: 'alarm',
    data: {
      ...state,
      size: drawingSize(context.size, 2),
      title: nameOf(context, tile),
      line: lineOf(context, tile),
      modes: modes.options.map(({ value, label }) => ({
        id: value,
        label: label.text,
        current: value === modes.current,
        fixed: modeAsk(tile, value) === null,
      })),
    },
  }
}

/** A lock, a door, a gate, a garage: never at a press. */
export function locked(context: MapContext, tile: DeviceTile): Drawn {
  const plain = baseTile(context, tile)
  return plain.kind === 'base' ? { kind: 'lock', data: plain.data } : plain
}
