/** The detail of the device whose sheet is open, read again each time its tile is another one. */
import {
  type DeviceDetail,
  type DeviceTile,
  deviceTilesCapability,
  LocaleSchema,
} from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import { drawnDevice } from '../../dashboards/model/containers'
import { PERSON } from '../native-host'

export interface DetailAnswered {
  /** `null`: not read yet, or not there for this person. */
  readonly detail: DeviceDetail | null
  readonly status: 'pending' | 'failed' | 'ok'
  readonly retry: () => void
}

export function useDetail(deviceId: number, tile: DeviceTile, connected: boolean): DetailAnswered {
  const client = useCapClient()
  const { language } = useDashboardHost()
  const drawn = drawnDevice(tile, deviceId)
  const read = useQuery({
    queryKey: ['dashboards', PERSON, 'detail', language, drawn],
    enabled: connected,
    queryFn: async () => {
      const answer = await client.query('deviceTiles', 'getDetail', {
        deviceId: drawn,
        locale: LocaleSchema.parse(language),
        ...(tile.choiceFrom !== undefined && { choiceFrom: tile.choiceFrom }),
      })
      const parsed = deviceTilesCapability.methods.getDetail.output.parse(answer)
      if (parsed.unchanged) throw new Error('the hub answered "unchanged" to a full read')
      return parsed.detail
    },
  })
  const { refetch } = read
  const shown = useRef(tile)
  useEffect(() => {
    if (shown.current === tile) return
    shown.current = tile
    if (connected) void refetch()
  }, [tile, connected, refetch])
  const detail = read.data ?? null
  const status = read.data !== undefined ? 'ok' : read.isError ? 'failed' : 'pending'
  return { detail, status, retry: () => void refetch() }
}
