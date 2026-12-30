/** A light, a fan, a blind, a volume: a number from 0 to 100, filled along the tile or drawn as a blind. */
import type { DeviceTile } from '@dominevo/types'
import { secondaryOf } from '../../dashboards/model/large-form'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

/** How open a cover is, from 0 to 1, whatever end its numbers call open. */
export function openShare(tile: DeviceTile): number | null {
  const position = secondaryOf(tile, 'position')
  if (!position || position.value === null) return null
  const open = position.openValue ?? 100
  const closed = position.closedValue ?? 0
  return open === closed ? null : (position.value - closed) / (open - closed)
}

/** What the bar of a tile is of; `undefined` for a device without one. */
export function levelOf(tile: DeviceTile): number | null | undefined {
  if (secondaryOf(tile, 'position')) {
    const share = openShare(tile)
    return share === null ? null : Math.round(share * 100)
  }
  return (secondaryOf(tile, 'level') ?? secondaryOf(tile, 'speed'))?.value
}

export function sliderTile(context: MapContext, tile: DeviceTile, value: number | null): Drawn {
  const off = tile.state === 'off'
  return {
    kind: 'slider',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 1),
      name: nameOf(context, tile),
      line: lineOf(context, tile),
      icon: iconOf(context, tile),
      tone: tile.kind === 'light' ? toneOfTile(context, tile) : off ? 'neutral' : 'info',
      value: off ? 0 : value,
      min: 0,
      max: 100,
      step: 1,
      dragLine: '{value}%',
    },
  }
}

export function blindsTile(context: MapContext, tile: DeviceTile): Drawn {
  const name = nameOf(context, tile)
  return {
    kind: 'blinds',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 2),
      title: name,
      blinds: [{ id: 'one', name, open: openShare(tile), line: lineOf(context, tile) }],
    },
  }
}
