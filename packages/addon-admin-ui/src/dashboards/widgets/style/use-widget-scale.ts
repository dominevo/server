/** The sizes of the widgets that have a style, for the grid and the dialogs of the editor. */
import { AlarmPanelStatusSchema, type DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useTrpcClient } from '@dominevo/ui-library'
import { useQueries } from '@tanstack/react-query'
import { useAuth } from '../../../contexts/auth-context'
import type { PageTiles, TileRead } from '../../data/page-tiles'
import { NOT_READY_RETRY } from '../../data/read-errors'
import { deviceStatusKey } from '../../data/use-device-status'
import { modesOf } from '../../model/alarm-modes'
import { cardScaleOf } from '../../model/card-scales'
import { drawnDevice } from '../../model/containers'
import type { StyleScale } from '../../model/size-scale'
import {
  type DrawnStyle,
  drawnStyleOf,
  ownSubjectOf,
  scaleOf,
  sizesOfStyle,
} from '../../model/style-sizes'
import { styleSubjectOf } from '../../model/style-subject'

const ALARM_CAP = 'alarm-panel'

/** The sizes of a style for a widget, `tile` being that of its device; `null` while they cannot be told. */
export type ScaleOfTile = (
  widget: DashboardWidget,
  tile: DeviceTile | null,
  style: DrawnStyle,
) => StyleScale | null

/** How many modes a panel has is in what it reports: `tiles` are the ones that may be asked for. */
export function useScaleOfTile(tiles: readonly DeviceTile[]): ScaleOfTile {
  const client = useTrpcClient()
  const callerId = useAuth().user?.id
  const panels = tiles.filter((tile) => styleSubjectOf(tile) === 'alarm')
  const ids = [...new Set(panels.map((tile) => drawnDevice(tile, tile.authority)))]
  const reads = useQueries({
    queries: ids.map((deviceId) => ({
      queryKey: deviceStatusKey(callerId, ALARM_CAP, deviceId),
      networkMode: 'always' as const,
      ...NOT_READY_RETRY,
      queryFn: async () => {
        const value: unknown = await client.alarmPanel.getStatus.query({ deviceId })
        return value === null ? null : AlarmPanelStatusSchema.parse(value)
      },
    })),
  })
  // Refused or failed: what the tile offers is all there is to count.
  const modes = new Map(
    ids.flatMap((id, index) => {
      const read = reads[index]
      return read === undefined || read.isPending ? [] : [[id, read.data ?? null] as const]
    }),
  )
  return (widget, tile, style) => {
    const own = ownSubjectOf(widget)
    if (own !== null) return scaleOf(own, style, null)
    if (tile === null) return null
    if (style === 'full') return cardScaleOf(tile)
    const status = modes.get(drawnDevice(tile, tile.authority))
    const count = status === undefined ? null : modesOf(tile, status).shown.length
    return scaleOf(styleSubjectOf(tile), style, count)
  }
}

/** The sizes each widget may have: `undefined` for one that may have any, none while not known. */
export type SizesOfWidget = (widget: DashboardWidget) => StyleScale['sizes'] | undefined

const NOT_KNOWN: StyleScale['sizes'] = []

export function useSizesOfWidget(
  widgets: readonly DashboardWidget[],
  tileOf: PageTiles['tileOf'],
): SizesOfWidget {
  const readOf = ({ devices: [deviceId] }: DashboardWidget): TileRead =>
    deviceId === undefined ? { status: 'gone' } : tileOf(deviceId)
  const styled = widgets.filter((widget) => drawnStyleOf(widget) !== null)
  const scaleOfTile = useScaleOfTile(
    styled.flatMap((widget) => {
      const read = readOf(widget)
      return read.status === 'ok' ? [read.tile] : []
    }),
  )
  return (widget) => {
    const style = drawnStyleOf(widget)
    if (style === null) return undefined
    if (ownSubjectOf(widget) !== null) return sizesOfStyle(widget)
    const read = readOf(widget)
    if (read.status === 'pending') return NOT_KNOWN
    // The device is gone, or was not read: the sizes its style has for one or another.
    if (read.status !== 'ok') return sizesOfStyle(widget)
    return scaleOfTile(widget, read.tile, style)?.sizes ?? NOT_KNOWN
  }
}
