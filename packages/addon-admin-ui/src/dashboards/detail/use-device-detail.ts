/**
 * What the hub shows of one device to the person who asks: `getDetail` answers with what they may
 * see, and with controls only when they may act. Read again when the device changes.
 *
 * The tile is read first: it says whether this person may see the device, and which device it draws.
 * A container is drawn as its main child, while its own detail is empty. The main child goes by the
 * name of its container here as on the page (`data/widget-tiles.ts`), so both tiles are read.
 */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import { type HeroLang, heroLang, useTrpcClient } from '@dominevo/ui-library'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { callFailureOf } from '../data/call-failure'
import { useLiveRead, useOnceLater } from '../data/live-read'
import { SAFETY_READ_MS } from '../data/page-tiles'
import { useContainers } from '../data/rooms'
import { containerOver } from '../model/containers'
import type { CommandEffects } from '../widgets/use-tile-commands'

/** A lock or a cover still moving is read again this soon. */
const SETTLE_MS = 1_500

interface DetailAnswer {
  readonly detail: DeviceDetail | null
  /** Absent when there is no detail to compare with: the next read must bring everything. */
  readonly revision?: string
}

export type DetailRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly retry: () => void }
  /** The hub answered: not there, or not for this person. */
  | { readonly status: 'gone' }
  | { readonly status: 'ok'; readonly detail: DeviceDetail; readonly effects: CommandEffects }

function readTiles(
  client: ReturnType<typeof useTrpcClient>,
  deviceIds: readonly number[],
  locale: HeroLang,
) {
  // No `ifChangedSince`: these are two tiles at most, and the answer always holds them.
  return client.deviceTiles.getTiles.query({ deviceIds: [...deviceIds], locale }).then((answer) => {
    if (answer.unchanged) throw new Error('the hub answered "unchanged" to a full read')
    return answer.tiles
  })
}

/** The device a tile draws: itself, or the main child of a container. */
export const drawnDevice = ({ ref }: DeviceTile, asked: number): number =>
  ref.kind === 'device' ? ref.deviceId : asked

/** A container keeps its own name over what its child shows. */
const withName = (detail: DeviceDetail, name: string): DeviceDetail => ({
  ...detail,
  tile: { ...detail.tile, name },
})

function heldOf(held: DetailAnswer | undefined): DetailAnswer {
  if (!held) throw new Error('the hub answered "unchanged" to a first read')
  return held
}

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
  const container = containerOver(useContainers(callerId), deviceId)
  const queryKey = useMemo(
    () => ['dashboards', callerId, 'detail', locale, deviceId, container ?? null],
    [callerId, locale, deviceId, container],
  )
  const read = useQuery({
    queryKey,
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    // What was read stays while the same device is read again with its container.
    placeholderData: (before, query) =>
      query?.queryKey[1] === callerId && query.queryKey[4] === deviceId ? before : undefined,
    queryFn: async (): Promise<DetailAnswer> => {
      const held = queries.getQueryData<DetailAnswer>(queryKey)
      try {
        const asked = [deviceId, ...(container === undefined ? [] : [container])]
        const [tile, whole] = await readTiles(client, asked, locale)
        if (!tile) return { detail: null }
        const drawn = drawnDevice(tile, deviceId)
        const answer = await client.deviceTiles.getDetail.query({
          deviceId: drawn,
          locale,
          ...(tile.choiceFrom !== undefined && { choiceFrom: tile.choiceFrom }),
          ...(held?.revision !== undefined && { ifChangedSince: held.revision }),
        })
        const { detail, revision } = answer.unchanged ? heldOf(held) : answer
        // The tile was there: this device could not be read now.
        if (detail === null) throw new Error('the hub could not read the device')
        const isWhole = whole && container !== undefined && drawnDevice(whole, container) === drawn
        const named = isWhole
          ? withName(detail, whole.name)
          : drawn === deviceId
            ? detail
            : withName(detail, tile.name)
        return { detail: named, ...(revision !== undefined && { revision }) }
      } catch (error) {
        // Not shared with this person, or no longer: an answer, not a read that failed.
        if (callFailureOf(error).code === 'no-access') return { detail: null }
        throw error
      }
    },
  })
  const detail = read.data?.detail
  const devices = useMemo(() => shownDevices(deviceId, detail), [deviceId, detail])
  const { connected, reload, reloadIfSeen } = useLiveRead({ queryKey, read, devices })
  const settle = useOnceLater(reloadIfSeen, SETTLE_MS)
  const effects = useMemo<CommandEffects>(
    () => ({
      deviceId,
      connected,
      reload,
      settle,
      // The tile is only the head of it: its rows changed too.
      replace: reload,
    }),
    [deviceId, connected, reload, settle],
  )
  return useMemo<DetailRead>(() => {
    if (detail) return { status: 'ok', detail, effects }
    if (detail === null) return { status: 'gone' }
    return read.isError ? { status: 'failed', retry: reload } : { status: 'pending' }
  }, [detail, effects, read.isError, reload])
}
