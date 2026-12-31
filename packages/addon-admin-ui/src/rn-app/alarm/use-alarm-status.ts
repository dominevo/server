/** What an alarm panel reports, read while its sheet is open and again each time its tile is another. */
import { type AlarmPanelStatus, AlarmPanelStatusSchema, type DeviceTile } from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { PERSON } from '../native-host'

/** `null`: not read, or the panel says nothing. */
export function useAlarmStatus(
  deviceId: number,
  tile: DeviceTile,
  connected: boolean,
): AlarmPanelStatus | null {
  const client = useCapClient()
  const read = useQuery({
    queryKey: ['dashboards', PERSON, 'alarm', deviceId],
    enabled: connected,
    queryFn: async () => {
      const answer = await client.query('alarmPanel', 'getStatus', { deviceId })
      return AlarmPanelStatusSchema.nullable().parse(answer)
    },
  })
  const { refetch } = read
  const shown = useRef(tile)
  useEffect(() => {
    if (shown.current === tile) return
    shown.current = tile
    if (connected) void refetch()
  }, [tile, connected, refetch])
  return read.data ?? null
}
