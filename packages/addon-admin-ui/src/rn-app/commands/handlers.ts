/**
 * The callbacks of a drawn tile: one for each control the hub offers something on, none for the others,
 * so that what does nothing does not look as if it did.
 */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { drawnDevice } from '../../dashboards/model/containers'
import { brightnessAsks, type DeviceAsk, lampsSummary } from '../../dashboards/model/lamps'
import { choiceOf } from '../../dashboards/model/large-form'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { STEP_DOWN, STEP_UP } from '../map/control-climate'
import type { Drawn, LightsControlDrawn } from '../map/drawn'
import { LIGHTS_LIST, LIGHTS_POWER } from '../map/lights-control'
import type { RoomTileData } from '../tiles/RoomTile'
import type { TileAsk as Press } from '../tiles/types'
import { buttonAsk, levelAsk, mainAsk, modeAsk, onlyLooked } from './offered'

export interface TileHandlers {
  readonly onPress?: () => void
  readonly onSet?: (value: number) => void
  readonly onStep?: (by: -1 | 1) => void
  readonly onToggle?: (id: string) => void
  readonly onButton?: (id: string) => void
  readonly onAsk?: (press: Press) => void
  /** Opens the sheet of the device; it commands nothing. */
  readonly onLongPress?: () => void
  /** The same for one member of a widget that draws several, as the lamps of a room. */
  readonly onOpen?: (id: string) => void
  /** What that is called, for a screen reader. */
  readonly openLabel?: string
}

export interface Reach {
  /** The device whose tile is drawn, where the widget is of one. */
  readonly deviceId: number | undefined
  readonly tileOf: (deviceId: number) => TileRead
  readonly ask: (deviceId: number, ask: TileAsk) => void
  readonly step: ((by: -1 | 1) => void) | undefined
  readonly open: (deviceId: number) => void
  /** The page a tap on the widget was set to open, where the dashboard still has it. */
  readonly page?: { readonly label: string; readonly open: () => void } | undefined
  /** Several blinds of a room: one of them is chosen. */
  readonly listShades?: (name: string, deviceIds: readonly number[]) => void
  /** Several devices of one widget, under the title given: one of them is chosen. */
  readonly listDevices?: (title: string, deviceIds: readonly number[]) => void
  /** What the list of a widget's devices is called, for a screen reader. */
  readonly listLabel?: string
  /** The viewer's own page of a camera. */
  readonly openCamera: (deviceId: number) => void
  readonly openLabel: string
}

export function handlersFor(drawn: Drawn, reach: Reach): TileHandlers {
  const { deviceId, tileOf, open, openLabel } = reach
  if (drawn.kind === 'room') return roomHandlers(drawn.data, reach)
  if (drawn.kind === 'lights-control') return lightsHandlers(drawn, reach)
  const commands = commandsFor(drawn, reach)
  // Each lamp of a room has its own sheet.
  if (drawn.kind === 'lights') {
    const onOpen = (lamp: string): void => {
      if (tileOf(Number(lamp)).status === 'ok') open(Number(lamp))
    }
    return { ...commands, onOpen }
  }
  // Whoever may only look opens the sheet too: it reads.
  if (deviceId === undefined || tileOf(deviceId).status !== 'ok') return commands
  const onLongPress = (): void => open(deviceId)
  const read = tileOf(deviceId)
  if (read.status === 'ok' && read.tile.kind === 'camera') {
    const onPress = (): void => reach.openCamera(drawnDevice(read.tile, deviceId))
    return { ...commands, onPress, onLongPress, openLabel }
  }
  // A tile whose press does nothing else opens at a press.
  const idle = !commands.onPress && !commands.onAsk
  const pressOpens = idle && ['base', 'value', 'quick'].includes(drawn.kind)
  return { ...commands, onLongPress, openLabel, ...(pressOpens && { onPress: onLongPress }) }
}

/**
 * One button and one bar for the lights of a room: each light is sent its own command, and only what
 * the hub offers on it without a question. A long press, and the list button, open them one by one.
 */
function lightsHandlers(drawn: LightsControlDrawn, reach: Reach): TileHandlers {
  const { lamps, title, levelLabel, data } = drawn
  const { ask, listDevices, listLabel } = reach
  const each = (asks: readonly DeviceAsk[]): void => {
    for (const one of asks) ask(one.deviceId, one.ask)
  }
  const power = (): void => each(lampsSummary(lamps).power?.asks ?? [])
  const list = (): void =>
    listDevices?.(
      title,
      lamps.map((lamp) => lamp.deviceId),
    )
  return {
    ...(data.size.w === 1 && { onPress: power }),
    onButton: (id) => {
      if (id === LIGHTS_POWER) power()
      if (id === LIGHTS_LIST) list()
    },
    onSet: (value) => each(brightnessAsks(lamps, value, levelLabel)),
    onLongPress: list,
    ...(listLabel !== undefined && { openLabel: listLabel }),
  }
}

/** The lamp button does what the web's does: what the hub offers on each lamp, one command each. */
function roomHandlers(data: RoomTileData, reach: Reach): TileHandlers {
  const { ask, open, page, listShades } = reach
  const onButton = (id: string): void => {
    if (id === 'lamps') for (const one of data.lamps?.asks ?? []) ask(one.deviceId, one.ask)
    const [first, ...others] = id === 'shades' ? (data.shades?.deviceIds ?? []) : []
    if (first === undefined) return
    if (others.length === 0) return open(first)
    listShades?.(data.name, [first, ...others])
  }
  return { onButton, ...(page && { onPress: page.open, openLabel: page.label }) }
}

function commandsFor(drawn: Drawn, { deviceId, tileOf, ask, step, open }: Reach): TileHandlers {
  const tileNow = (id: number): DeviceTile | null => {
    const read = tileOf(id)
    return read.status === 'ok' && !onlyLooked(read.tile) ? read.tile : null
  }
  if (drawn.kind === 'lights') {
    return {
      onToggle: (lamp) => {
        const tile = tileNow(Number(lamp))
        const main = tile && mainAsk(tile)
        if (main) ask(Number(lamp), main)
      },
    }
  }
  if (deviceId === undefined) return {}
  const tile = tileNow(deviceId)
  if (!tile) return {}
  const sent = (given: TileAsk | null): (() => void) | undefined =>
    given ? () => ask(deviceId, given) : undefined
  // A panel that wants a code is chosen in its sheet, where the pad is.
  const coded = tile.kind === 'alarm' && tile.primary?.needsInput === true
  const onPress = coded ? () => open(deviceId) : sent(mainAsk(tile))
  switch (drawn.kind) {
    case 'base':
    case 'blinds':
      return { onPress }
    case 'lock':
      // Its drawing sends every press to the question.
      return { onAsk: onPress && (() => onPress()) }
    case 'slider': {
      const level = levelAsk(tile)
      return { onPress, ...(level && { onSet: (value) => ask(deviceId, level(value)) }) }
    }
    case 'control': {
      const level = levelAsk(tile)
      const { buttons } = drawn.data
      return {
        onPress,
        onButton: (id) => {
          const pressed = buttons.find((one) => one.id === id)
          if (pressed?.ask) ask(deviceId, pressed.ask)
        },
        ...(level && { onSet: (value) => ask(deviceId, level(value)) }),
      }
    }
    case 'climate':
      return { onStep: step }
    case 'control-climate': {
      const choice = choiceOf(tile)
      return {
        onButton: (id) => {
          if (id === STEP_DOWN || id === STEP_UP) return step?.(id === STEP_UP ? 1 : -1)
          const chosen = choice?.options.find((one) => one.value === id)
          if (choice && chosen) {
            ask(deviceId, { command: choice.command, label: chosen.label.text, value: id })
          }
        },
      }
    }
    case 'media':
      return { onButton: (id) => sent(buttonAsk(tile, id))?.() }
    case 'alarm':
      return {
        onAsk: (press) => {
          if (press.kind !== 'choose') return
          if (coded) return open(deviceId)
          sent(modeAsk(tile, press.id))?.()
        },
      }
    default:
      return {}
  }
}
