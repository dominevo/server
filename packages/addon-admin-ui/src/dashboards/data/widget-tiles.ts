/**
 * The tiles of a page, with the devices of its widgets named: a device that is the main child of a
 * container goes by the name of the container, which is what the person knows. Nothing of it is stored,
 * so it holds for the widgets already on a page and follows the container when that is renamed. A name
 * the person typed is a setting of the widget and wins where the widget is drawn.
 */
import type { DeviceTile } from '@dominevo/types'
import { useMemo } from 'react'
import { drawnDevice } from '../detail/use-device-detail'
import { containerOver } from '../model/containers'
import { type PageTiles, type TileRead, usePageTiles } from './page-tiles'
import { useContainers } from './rooms'

/** The same tile under the same name is the same object: a widget takes a new one for a new answer. */
const renamed = new WeakMap<DeviceTile, DeviceTile>()

function withName(tile: DeviceTile, name: string): DeviceTile {
  if (tile.name === name) return tile
  const before = renamed.get(tile)
  if (before?.name === name) return before
  const next = { ...tile, name }
  renamed.set(tile, next)
  return next
}

/** `device` under the name of `container`, when the hub draws that container as this device. */
export function namedAfter(device: TileRead, container: TileRead, containerId: number): TileRead {
  if (device.status !== 'ok' || container.status !== 'ok') return device
  const { tile } = device
  if (drawnDevice(container.tile, containerId) !== drawnDevice(tile, tile.authority)) return device
  return { status: 'ok', tile: withName(tile, container.tile.name) }
}

/** `own` are the devices of the widgets, `others` what else the page shows: a list, a room, a rule. */
export function useWidgetTiles(
  callerId: string,
  own: readonly number[],
  others: readonly number[],
): PageTiles {
  const containers = useContainers(callerId, own.length > 0)
  const over = useMemo(
    () =>
      new Map(
        own.flatMap((id): (readonly [number, number])[] => {
          const container = containerOver(containers, id)
          return container === undefined ? [] : [[id, container]]
        }),
      ),
    [own, containers],
  )
  const deviceIds = useMemo(() => [...own, ...others, ...over.values()], [own, others, over])
  const tiles = usePageTiles(callerId, deviceIds)
  return useMemo<PageTiles>(
    () => ({
      ...tiles,
      tileOf: (deviceId) => {
        const read = tiles.tileOf(deviceId)
        const container = over.get(deviceId)
        return container === undefined ? read : namedAfter(read, tiles.tileOf(container), container)
      },
    }),
    [tiles, over],
  )
}
