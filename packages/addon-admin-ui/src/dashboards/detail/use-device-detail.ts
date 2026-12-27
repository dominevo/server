/**
 * What the hub shows of one device to the person who asks: `getDetail` answers with what they may
 * see, and with controls only when they may act. Read again when the device changes.
 */
import type { DeviceDetail } from '@dominevo/types'
import { heroLang, useTrpcClient } from '@dominevo/ui-library'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { callFailureOf } from '../data/call-failure'
import { useLiveRead, useOnceLater } from '../data/live-read'
import { SAFETY_READ_MS } from '../data/page-tiles'
import type { CommandEffects } from '../widgets/use-tile-commands'

/** A lock or a cover still moving is read again this soon. */
const SETTLE_MS = 1_500

interface DetailAnswer {
  readonly detail: DeviceDetail | null
  /** Absent once the tile was replaced here: the next read must bring everything. */
  readonly revision?: string
}

export type DetailRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly retry: () => void }
  /** The hub answered: not there, or not for this person. */
  | { readonly status: 'gone' }
  | { readonly status: 'ok'; readonly detail: DeviceDetail; readonly effects: CommandEffects }

/** Every device whose change shows in the detail: a tile can stand for another device. */
function shownDevices(deviceId: number, detail: DeviceDetail | null | undefined) {
  if (!detail) return new Set([deviceId])
  const { authority, ref } = detail.tile
  return new Set([deviceId, authority, ...(ref.kind === 'device' ? [ref.deviceId] : [])])
}

export function useDeviceDetail(callerId: string, deviceId: number): DetailRead {
  const client = useTrpcClient()
  const queries = useQueryClient()
  const locale = heroLang(useTranslation().i18n.language)
  const queryKey = useMemo(
    () => ['dashboards', callerId, 'detail', locale, deviceId],
    [callerId, locale, deviceId],
  )
  const read = useQuery({
    queryKey,
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    queryFn: async (): Promise<DetailAnswer> => {
      const held = queries.getQueryData<DetailAnswer>(queryKey)
      const answer = await client.deviceTiles.getDetail
        .query({
          deviceId,
          locale,
          ...(held?.revision !== undefined && { ifChangedSince: held.revision }),
        })
        .catch((error: unknown) => {
          // Not shared with this person, or no longer: an answer, not a read that failed.
          if (callFailureOf(error).code === 'no-access') return null
          throw error
        })
      if (answer === null) return { detail: null }
      if (!answer.unchanged) return { detail: answer.detail, revision: answer.revision }
      if (!held) throw new Error('the hub answered "unchanged" to a first read')
      return held
    },
  })
  const detail = read.data?.detail
  const devices = useMemo(() => shownDevices(deviceId, detail), [deviceId, detail])
  const { connected, reload, reloadIfSeen } = useLiveRead({ queryKey, read, devices })
  const settle = useOnceLater(reloadIfSeen, SETTLE_MS)
  const effects = useMemo<CommandEffects>(
    () => ({
      connected,
      reload,
      settle,
      // The tile is only the head of it: its rows changed too.
      replace: reload,
    }),
    [connected, reload, settle],
  )
  return useMemo<DetailRead>(() => {
    if (detail) return { status: 'ok', detail, effects }
    if (detail === null) return { status: 'gone' }
    return read.isError ? { status: 'failed', retry: reload } : { status: 'pending' }
  }, [detail, effects, read.isError, reload])
}
