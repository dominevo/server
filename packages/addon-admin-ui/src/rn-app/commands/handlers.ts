/**
 * The callbacks of a drawn tile: one for each control the hub offers something on, none for the others,
 * so that what does nothing does not look as if it did.
 */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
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
}

export interface Reach {
  /** The device whose tile is drawn, where the widget is of one. */
  readonly deviceId: number | undefined
  readonly tileOf: (deviceId: number) => TileRead
  readonly ask: (deviceId: number, ask: TileAsk) => void
  readonly step: ((by: -1 | 1) => void) | undefined
}

export function handlersFor(drawn: Drawn, { deviceId, tileOf, ask, step }: Reach): TileHandlers {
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
  const onPress = sent(mainAsk(tile))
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
          if (press.kind === 'choose') sent(modeAsk(tile, press.id))?.()
        },
      }
    default:
      return {}
  }
}
