/**
 * The detail of one device, as the web's detail reads it: again each time its tile is another one,
 * when the device changes, and at an interval while the page is seen.
 */
import {
  type DeviceDetail,
  type DeviceTile,
  deviceTilesCapability,
  LocaleSchema,
} from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useDashboardHost, useHostSeen } from '../../dashboards/data/host'
import { useLiveRead } from '../../dashboards/data/live-read'
import { SAFETY_READ_MS } from '../../dashboards/data/safety-read'
import { drawnDevice } from '../../dashboards/model/containers'
import { PERSON } from '../native-host'
import { useReadAgain } from '../read-again'

export interface DetailAnswered {
  /** `null`: not read yet, or not there for this person. */
  readonly detail: DeviceDetail | null
  readonly status: 'pending' | 'failed' | 'ok'
  /** What is shown could not be read again. */
  readonly old: boolean
  readonly retry: () => void
}

export function useDetail(deviceId: number, tile: DeviceTile, connected: boolean): DetailAnswered {
  const client = useCapClient()
  const { language } = useDashboardHost()
  const drawn = drawnDevice(tile, deviceId)
  const seen = useHostSeen()
  const queryKey = useMemo(
    () => ['dashboards', PERSON, 'detail', language, drawn],
    [language, drawn],
  )
  const read = useQuery({
    queryKey,
    enabled: connected,
    refetchInterval: seen ? SAFETY_READ_MS : false,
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
  useReadAgain(tile, connected, refetch)
  const { authority, ref } = tile
  const other = ref.kind === 'device' ? ref.deviceId : drawn
  const devices = useMemo(
    () => new Set([deviceId, drawn, authority, other]),
    [deviceId, drawn, authority, other],
  )
  useLiveRead({ queryKey, read, devices, enabled: connected })
  const detail = read.data ?? null
  const status = read.data !== undefined ? 'ok' : read.isError ? 'failed' : 'pending'
  const old = read.data !== undefined && read.isError
  return { detail, status, old, retry: () => void refetch() }
}
