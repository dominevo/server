/** An alarm panel: its modes where the tile has the room. It asks before it does anything. */
import type { DeviceTile } from '@dominevo/types'
import type { Mode } from '../../dashboards/model/alarm-modes'
import { secondaryOf } from '../../dashboards/model/large-form'
import { drawnStyleOf } from '../../dashboards/model/style-sizes'
import { modeAsk, onlyLooked } from '../commands/offered'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { ALARM_ICONS } from './mode-icons'
import { baseTile } from './plain'
import { iconOf, lineOf, nameOf, statusOf, tileState, toneOfTile } from './state'

const WIDE = 4
const MODES_IN_ROW = 4

export function alarmTile(context: MapContext, tile: DeviceTile): Drawn {
  const modes = secondaryOf(tile, 'modes')
  const { w, h } = context.size
  const control =
    drawnStyleOf(context.widget) === 'control' &&
    statusOf(tile) === 'ok' &&
    !onlyLooked(tile) &&
    modes !== undefined &&
    fits(w, h, modes.options.length)
  const alarmed = tile.state === 'triggered' && { alarmed: true }
  if (!modes || (!control && (w < 4 || h < 2))) {
    const plain = locked(context, tile)
    return plain.kind === 'lock' ? { kind: 'lock', data: { ...plain.data, ...alarmed } } : plain
  }
  const { asks: _asks, ...state } = tileState(context, tile)
  return {
    kind: 'alarm',
    data: {
      ...state,
      ...alarmed,
      size: drawingSize(context.size, control ? 3 : 2),
      ...(control && { control: { icon: iconOf(context, tile), tone: toneOfTile(context, tile) } }),
      title: nameOf(context, tile),
      line: lineOf(context, tile),
      modes: modes.options.map(({ value, label }) => ({
        id: value,
        label: label.text,
        current: value === modes.current,
        fixed: modeAsk(tile, value) === null,
        ...(control && isMode(value) && { icon: ALARM_ICONS[value].icon }),
      })),
    },
  }
}

const isMode = (id: string): id is Mode => Object.hasOwn(ALARM_ICONS, id)

/**
 * Whether a button for each mode has room: four in two by two, six in two or three rows. Never in one
 * row: the buttons would leave none for the name and the state of the panel, and a tile offers only
 * the modes the panel is not in, so none of them says where it stands.
 */
function fits(w: number, h: number, modes: number): boolean {
  if (w < 2 || h < 2) return false
  const few = modes <= MODES_IN_ROW
  return w >= WIDE || few || h > 2
}

/** A lock, a door, a gate, a garage: never at a press. */
export function locked(context: MapContext, tile: DeviceTile): Drawn {
  const plain = baseTile(context, tile)
  return plain.kind === 'base' ? { kind: 'lock', data: plain.data } : plain
}
