/**
 * The callbacks of a drawn tile: one for each control the hub offers something on, none for the others,
 * so that what does nothing does not look as if it did.
 */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { drawnDevice } from '../../dashboards/model/containers'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import type { Drawn } from '../map/drawn'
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
  /** The viewer's own page of a camera. */
  readonly openCamera: (deviceId: number) => void
  readonly openLabel: string
}

export function handlersFor(drawn: Drawn, reach: Reach): TileHandlers {
  const { deviceId, tileOf, open, openLabel } = reach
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
  const pressOpens = idle && (drawn.kind === 'base' || drawn.kind === 'value')
  return { ...commands, onLongPress, openLabel, ...(pressOpens && { onPress: onLongPress }) }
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
    case 'climate':
      return { onStep: step }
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
