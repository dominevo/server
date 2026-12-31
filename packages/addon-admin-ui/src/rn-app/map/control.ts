/** A device in the control style: what the hub offers on it, on the tile itself. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import {
  coverPresses,
  isPress,
  type PressPart,
  pressesOf,
  secondaryOf,
  stepperOf,
} from '../../dashboards/model/large-form'
import { drawnStyleOf } from '../../dashboards/model/style-sizes'
import { drawnSubjectOf } from '../../dashboards/model/style-subject'
import { withUnit } from '../../dashboards/model/tenths'
import { unitsOf } from '../../dashboards/model/tile-controls'
import { levelAsk, mainAsk, onlyLooked, pressAsks } from '../commands/offered'
import type { ControlBar } from '../tiles/ControlTile'
import { drawingSize, type MapContext } from './context'
import { climateControl } from './control-climate'
import { playerControl } from './control-player'
import type { Drawn } from './drawn'
import { openShare } from './level'
import { iconOf, lineOf, nameOf, statusOf, tileState, toneOfTile } from './state'

type Kind = 'cover' | 'light' | 'fan'

/** As many buttons as a row of a phone takes beside each other. */
const IN_ROW = 3

/** A light or a fan is turned on and off: the other switches of its row are in its sheet. */
const powerOf = (tile: DeviceTile): readonly PressPart[] =>
  unitsOf(tile)
    .find(({ parts }) => parts.some(isPress))
    ?.parts.filter(isPress)
    .slice(0, 1) ?? []

function pressesFor(tile: DeviceTile, kind: Kind, w: number, h: number): readonly PressPart[] {
  if (kind !== 'cover') return powerOf(tile)
  if (h === 1) return pressesOf(tile).slice(0, IN_ROW)
  return w > 2 ? pressesOf(tile) : coverPresses(tile, h)
}

function barOf(
  context: MapContext,
  tile: DeviceTile,
  kind: Kind,
  upright: boolean,
): ControlBar | null {
  if (kind === 'cover') {
    const share = secondaryOf(tile, 'position') ? openShare(tile) : undefined
    if (share === undefined) return null
    return {
      value: share === null ? null : Math.round(share * 100),
      // Upright it hangs from the top, like what it stands for.
      from: upright ? 'top' : 'left',
      tone: 'neutral',
      fixed: levelAsk(tile) === null,
    }
  }
  const type = kind === 'light' ? 'level' : 'speed'
  const stepper = stepperOf(tile, type)
  if (!stepper) return null
  const value = secondaryOf(tile, type)?.value ?? stepper.value
  return {
    value: tile.state === 'off' ? 0 : value,
    from: upright ? 'bottom' : 'left',
    tone: tile.lit === true ? toneOfTile(context, tile) : 'neutral',
    fixed: false,
  }
}

const kindOf = ({ kind }: DeviceTile): Kind | null =>
  kind === 'cover' || kind === 'light' || kind === 'fan' ? kind : null

/** A lock and a device of buttons only: each of what the hub offers, with its word where it fits. */
function pressControl(context: MapContext, tile: DeviceTile): Drawn | null {
  const subject = tile.kind === 'lock' ? 'lock' : drawnSubjectOf(tile)
  if (subject !== 'lock' && subject !== 'buttons') return null
  const { w, h } = context.size
  const one = w === 1
  // Only a lock has one thing one cell can do.
  if (one && (subject !== 'lock' || mainAsk(tile) === null)) return null
  const size = drawingSize(context.size, one ? 1 : 3)
  const most = w < 4 ? IN_ROW : IN_ROW + 1
  const presses = pressAsks(tile, pressesOf(tile).slice(0, most))
  const [first] = presses
  if (!first) return null
  const word = presses.length === 1 || w >= 4
  return {
    kind: 'control',
    data: {
      ...tileState(context, tile),
      size,
      name: nameOf(context, tile),
      line: lineOf(context, tile),
      value: lineOf(context, tile),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      buttons: word ? presses.map((press) => ({ ...press, word: 'beside' as const })) : presses,
      bar: null,
      ...(one && { cell: { icon: iconOf(context, tile), word: first.label } }),
    },
  }
}

/** `null` = drawn as without the style: another device, one nobody may command, or nobody knows. */
export function controlTile(
  context: MapContext,
  tile: DeviceTile,
  playing: NowPlayingView | null,
): Drawn | null {
  if (drawnStyleOf(context.widget) !== 'control') return null
  if (statusOf(tile) !== 'ok' || onlyLooked(tile)) return null
  if (tile.thermal) return climateControl(context, tile, tile.thermal)
  if (tile.kind === 'media') return playerControl(context, tile, playing)
  const kind = kindOf(tile)
  if (kind === null) return pressControl(context, tile)
  const { w } = context.size
  // A blind has no single thing one cell could do.
  if (w === 1 && (kind === 'cover' || mainAsk(tile) === null)) return null
  const size = drawingSize(context.size, w === 1 ? 1 : 3)
  // Up and down are directions: neither is the state.
  const asked = kind === 'cover' ? { ...tile, lit: false } : tile
  const presses = pressAsks(asked, pressesFor(tile, kind, w, size.h))
  if (w > 1 && presses.length === 0) return null
  // One row of a cover has a bar only beside its three buttons, four cells wide.
  const bar =
    w === 1 || (kind === 'cover' && size.h === 1 && w < 4)
      ? null
      : barOf(context, tile, kind, size.h > 1 && w < 4)
  const percent =
    kind === 'fan' || tile.state === 'off' ? null : (bar?.value ?? shareOf(tile, kind))
  return {
    kind: 'control',
    data: {
      ...tileState(context, tile),
      size,
      name: nameOf(context, tile),
      line: lineOf(context, tile),
      value: percent === null ? lineOf(context, tile) : withUnit(percent, '%', context.language),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      buttons: presses,
      bar,
    },
  }
}

/** How far a blind is open, also where no bar is drawn for it. */
function shareOf(tile: DeviceTile, kind: Kind): number | null {
  if (kind !== 'cover') return null
  const share = openShare(tile)
  return share === null ? null : Math.round(share * 100)
}
