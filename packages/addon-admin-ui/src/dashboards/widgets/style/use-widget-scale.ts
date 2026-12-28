/** The sizes of the widgets that have a style, for the grid and the dialogs of the editor. */
import { AlarmPanelStatusSchema, type DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useTrpcClient } from '@dominevo/ui-library'
import { useQueries } from '@tanstack/react-query'
import { useAuth } from '../../../contexts/auth-context'
import type { PageTiles } from '../../data/page-tiles'
import { NOT_READY_RETRY } from '../../data/read-errors'
import { deviceStatusKey } from '../../data/use-device-status'
import { drawnDevice } from '../../detail/use-device-detail'
import { drawnStyleOf, type DrawnStyle, scaleOf, type StyleScale } from '../../model/style-sizes'
import { modesOf } from '../large/alarm-modes'
import { styleSubjectOf } from './style-subject'

const ALARM_CAP = 'alarm-panel'

/** The sizes of a style for one device; `null` while they cannot be told. */
export type ScaleOfTile = (tile: DeviceTile, style: DrawnStyle) => StyleScale | null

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
  return (tile, style) => {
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
  const readOf = ({ devices: [deviceId] }: DashboardWidget): DeviceTile | null => {
    const read = deviceId === undefined ? undefined : tileOf(deviceId)
    return read?.status === 'ok' ? read.tile : null
  }
  const styled = widgets.filter((widget) => drawnStyleOf(widget) !== null)
  const scaleOfTile = useScaleOfTile(styled.flatMap((widget) => readOf(widget) ?? []))
  return (widget) => {
    const style = drawnStyleOf(widget)
    if (style === null) return undefined
    const tile = readOf(widget)
    return (tile && scaleOfTile(tile, style)?.sizes) ?? NOT_KNOWN
  }
}
