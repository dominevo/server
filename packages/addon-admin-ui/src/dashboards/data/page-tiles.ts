/**
 * The device tiles of one page, read together: every widget takes its tile from here and none asks
 * the hub on its own. Read again when a device of the page changes, and every 30 s because an event
 * may be lost; a hidden page asks nothing and reads once when it is seen again.
 */
import type { DeviceTile } from '@dominevo/types'
import { heroLang, useTrpcClient } from '@dominevo/ui-library'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLiveRead, useOnceLater } from './live-read'
import { SAFETY_READ_MS } from './safety-read'

/** The most devices one `getTiles` takes. */
const TILES_PER_CALL = 64
/** A lock or a cover still moving is read again this soon. */
const SETTLE_MS = 1_500

type TileAnswer = DeviceTile | null

interface TileBatch {
  readonly ids: readonly number[]
  readonly tiles: readonly TileAnswer[]
  /** Absent once a tile was replaced here: the next read must bring everything. */
  readonly revision?: string
}

/** What one widget knows of its device. */
export type TileRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** The hub answered: not there, or not for this person. */
  | { readonly status: 'gone' }
  | { readonly status: 'ok'; readonly tile: DeviceTile }

export interface PageTiles {
  readonly tileOf: (deviceId: number) => TileRead
  /** The hub is away or the last read failed: the tiles shown are the ones from before. */
  readonly stale: boolean
  /** No command goes out without. */
  readonly connected: boolean
  readonly reload: () => void
  /** The tile the hub answered to a command. */
  readonly replace: (deviceId: number, tile: DeviceTile) => void
  /** Read again shortly: the device is still moving. */
  readonly settle: () => void
}

export const PageTilesContext = createContext<PageTiles | null>(null)

export function usePageTilesContext(): PageTiles {
  const tiles = useContext(PageTilesContext)
  if (!tiles) throw new Error('no PageTilesContext above this component')
  return tiles
}

export const useTile = (deviceId: number | undefined): TileRead => {
  const tiles = usePageTilesContext()
  return deviceId === undefined ? { status: 'gone' } : tiles.tileOf(deviceId)
}

function inCalls(ids: readonly number[]): readonly (readonly number[])[] {
  const calls = Math.ceil(ids.length / TILES_PER_CALL)
  return Array.from({ length: calls }, (_, i) =>
    ids.slice(i * TILES_PER_CALL, (i + 1) * TILES_PER_CALL),
  )
}

/** Every device whose change shows on the page: a tile can stand for another device than asked. */
function shownDevices(batches: readonly TileBatch[]): ReadonlySet<number> {
  return new Set(
    batches.flatMap((batch) => [
      ...batch.ids,
      ...batch.tiles.flatMap((tile) =>
        tile ? [tile.authority, ...(tile.ref.kind === 'device' ? [tile.ref.deviceId] : [])] : [],
      ),
    ]),
  )
}

interface KeptTiles {
  readonly callerId: string
  readonly batches: readonly TileBatch[]
}

const withTile = (batch: TileBatch, deviceId: number, tile: DeviceTile): TileBatch =>
  batch.ids.includes(deviceId)
    ? {
        ids: batch.ids,
        tiles: batch.tiles.map((old, i) => (batch.ids[i] === deviceId ? tile : old)),
      }
    : batch

/** `deviceIds` in any order, repeated or not. */
export function usePageTiles(callerId: string, deviceIds: readonly number[]): PageTiles {
  const client = useTrpcClient()
  const queries = useQueryClient()
  const locale = heroLang(useTranslation().i18n.language)
  const idsKey = [...new Set(deviceIds)].sort((a, b) => a - b).join(',')
  const ids = useMemo(() => (idsKey === '' ? [] : idsKey.split(',').map(Number)), [idsKey])
  const queryKey = useMemo(
    () => ['dashboards', callerId, 'tiles', locale, idsKey],
    [callerId, locale, idsKey],
  )

  const read = useQuery({
    queryKey,
    enabled: ids.length > 0,
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    // A page being edited gains and loses devices: the tiles already read stay while the new one is
    // read. Never the ones of another person.
    placeholderData: (before, query) => (query?.queryKey[1] === callerId ? before : undefined),
    queryFn: async (): Promise<readonly TileBatch[]> => {
      const before = queries.getQueryData<readonly TileBatch[]>(queryKey)
      return Promise.all(
        inCalls(ids).map(async (call, i) => {
          const held = before?.[i]
          const answer = await client.deviceTiles.getTiles.query({
            deviceIds: [...call],
            locale,
            ...(held?.revision !== undefined && { ifChangedSince: held.revision }),
          })
          if (!answer.unchanged) {
            return { ids: call, tiles: answer.tiles, revision: answer.revision }
          }
          if (!held) throw new Error('the hub answered "unchanged" to a first read')
          return held
        }),
      )
    },
  })

  // The placeholder goes when the first read of a new set of devices fails: the tiles known until then
  // stay, as they do when the same devices could not be read again.
  const kept = useRef<KeptTiles | null>(null)
  useEffect(() => {
    if (read.data) kept.current = { callerId, batches: read.data }
  }, [read.data, callerId])
  const data = read.data ?? (kept.current?.callerId === callerId ? kept.current.batches : undefined)
  // Asked again after a failure the read is "pending" once more, though nothing new is known.
  const isError = read.isError || (read.isPlaceholderData && read.errorUpdateCount > 0)
  const shown = useMemo(() => (data ? shownDevices(data) : new Set(ids)), [data, ids])
  const live = useLiveRead({ queryKey, read, devices: shown })
  const { connected, reload, reloadIfSeen, forgetNext } = live
  const settle = useOnceLater(reloadIfSeen, SETTLE_MS)

  const replace = useCallback(
    (deviceId: number, tile: DeviceTile) => {
      // A read already on its way may have left before the command: it is asked again, for the others.
      const reading = queries.isFetching({ queryKey, exact: true }) > 0
      // Only the tiles from before are here: there is no answer of this read to put it in.
      const unread = queries.getQueryData(queryKey) === undefined
      forgetNext()
      void queries.cancelQueries({ queryKey, exact: true }).then(() => {
        queries.setQueryData<readonly TileBatch[]>(queryKey, (batches) =>
          batches?.map((batch) => withTile(batch, deviceId, tile)),
        )
        if (reading || unread) reload()
      })
    },
    [queries, queryKey, reload, forgetNext],
  )

  const byId = useMemo(
    () =>
      new Map(
        (data ?? []).flatMap((batch) =>
          batch.ids.map((id, i): readonly [number, TileAnswer] => [id, batch.tiles[i] ?? null]),
        ),
      ),
    [data],
  )
  return useMemo<PageTiles>(
    () => ({
      tileOf: (deviceId) => {
        const tile = byId.get(deviceId)
        if (tile) return { status: 'ok', tile }
        if (tile === null) return { status: 'gone' }
        return { status: isError ? 'failed' : 'pending' }
      },
      stale: (isError || !connected) && data !== undefined,
      connected,
      reload,
      replace,
      settle,
    }),
    [byId, isError, connected, data, reload, replace, settle],
  )
}
