/**
 * The lights of a room in the control style: how many are on, one button and one brightness for all
 * of them. What a press asks of each light is the web's, from the shared model.
 */
import { type LampsSummary, lampsSummary } from '../../dashboards/model/lamps'
import type { RoomDevice } from '../../dashboards/model/room-tiles'
import { textSetting } from '../../dashboards/model/widget-name'
import type { ControlBar, ControlTileData } from '../tiles/ControlTile'
import type { TileTone } from '../tiles/types'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { stateOf } from './state'

/** The buttons of the tile, by what they do. */
export const LIGHTS_POWER = 'power'
export const LIGHTS_LIST = 'list'

/** From this width the bar lies, and a button alone says what it does in words. */
const WIDE = 4

type Button = ControlTileData['buttons'][number]

/** The accent the widget chose while a light is on; the colour of a lit lamp without one. */
function toneOf({ widget }: MapContext, lit: boolean): TileTone {
  if (!lit) return 'neutral'
  const accent = widget.look?.accent
  return accent === undefined || accent === 'primary' ? 'accent' : accent
}

function wordsOf({ text }: MapContext, { on, total, silent }: LampsSummary) {
  const known = text('dashboardsApp.lights.onOutOf', { count: on, total })
  return {
    count: text('dashboardsApp.lights.outOf', { count: on, total }),
    line:
      silent > 0 ? `${known}, ${text('dashboardsApp.lights.silent', { count: silent })}` : known,
  }
}

/**
 * `null` = drawn as without the style: no light answers, or nothing is offered to this person on any
 * of them. A light nobody answers for is said so, and is never among those that are off.
 */
export function lightsControl(
  context: MapContext,
  room: string,
  lamps: readonly RoomDevice[],
): Drawn | null {
  const summary = lampsSummary(lamps)
  const { power, brightness, on, total, silent } = summary
  if (total === 0 || silent === total) return null
  if (power === null && brightness === null) return null
  const { text, size, widget } = context
  const { w } = size
  if (w === 1 && power === null) return null
  const title = textSetting(widget, 'title')
  const whole = title ?? text('dashboardsApp.tile.lightsOf', { room })
  const drawn = drawingSize(size, w === 1 ? 1 : 2)
  const tall = drawn.h > 1
  const running = lamps.some(({ deviceId }) => context.running?.includes(deviceId) === true)
  const { count, line } = wordsOf(context, summary)
  const tone = toneOf(context, on > 0)
  const bar: ControlBar | null =
    w === 1 || brightness === null
      ? null
      : {
          value: brightness.value,
          from: tall && w < WIDE ? 'bottom' : 'left',
          tone,
          fixed: brightness.lamps.length === 0,
        }
  const alone = bar === null && (!tall || w >= WIDE)
  const powerButton: readonly Button[] =
    power === null
      ? []
      : [
          {
            id: LIGHTS_POWER,
            icon: 'power',
            label: text(`dashboardsApp.room.${power.turnsOn ? 'turnOn' : 'turnOff'}`),
            main: on > 0,
            on: on > 0,
            ...(alone && { word: 'beside' as const }),
          },
        ]
  const listButton: readonly Button[] = tall
    ? [
        {
          id: LIGHTS_LIST,
          icon: 'list',
          label: text('dashboardsApp.lights.oneByOne'),
          main: false,
          on: false,
        },
      ]
    : []
  return {
    kind: 'lights-control',
    lamps,
    title: whole,
    levelLabel: text('dashboardsApp.lights.brightness'),
    data: {
      ...stateOf(context, running ? 'running' : 'ok'),
      ...(running && { statusWord: text('dashboardsApp.command.running') }),
      size: drawn,
      // In two columns there is no room for more than the room: the lamp and the count say the rest.
      name: w === 1 ? whole : (title ?? (w === 2 ? room : whole)),
      line,
      value: count,
      icon: widget.look?.icon ?? 'lightbulb',
      tone,
      buttons: [...powerButton, ...listButton],
      bar,
      beside: true,
      ...(w === 1 && { cell: { icon: 'power', word: count } }),
    },
  }
}
