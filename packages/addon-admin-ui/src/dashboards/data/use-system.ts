/**
 * What an administrator's tile shows, read for it (planning#1667): one read of the hub for each
 * view, the ones the home-screen widgets make. What was read before is not kept as true once the
 * hub stops answering: the tile says since when it was not read. No web here: this file is part of
 * both.
 */
import { useMemo } from 'react'
import { type SystemRead, type SystemTold, type SystemView, systemSourceOf } from '../model/system'
import { type DashboardHubReads, useDashboardHost } from './host'
import { SAFETY_READ_MS } from './safety-read'
import { useWidgetRead } from './widget-read'

/** As many cameras as the tallest tile has lines for. */
const ROWS = 12

export interface SystemReading {
  readonly read: SystemRead
  /** Reads again; absent while a read is on its way or would change nothing. */
  readonly retry: (() => void) | undefined
}

type Tiles = DashboardHubReads['deviceTiles']

async function ask(
  tiles: Tiles,
  source: SystemTold['source'],
  locale: Parameters<Tiles['getSystemSummary']['query']>[0]['locale'],
): Promise<SystemTold> {
  if (source === 'system') {
    return { source, answer: await tiles.getSystemSummary.query({ locale }) }
  }
  if (source === 'cluster') return { source, answer: await tiles.getClusterSummary.query({}) }
  return { source, answer: await tiles.getRecordingSummary.query({ limit: ROWS }) }
}

/** `live` false: nothing is asked of the hub, as where the tile is only a picture of itself. */
export function useSystem(view: SystemView, live = true): SystemReading {
  const host = useDashboardHost()
  const client = host.useHub()
  const { language } = host
  const source = systemSourceOf(view)
  const got = useWidgetRead({
    key: ['system', source, language],
    everyMs: SAFETY_READ_MS,
    enabled: live,
    read: async () => ({ told: await ask(client.deviceTiles, source, language), at: Date.now() }),
  })
  return useMemo<SystemReading>(() => {
    if (got.status === 'pending') return { read: got, retry: undefined }
    // The hub says no to a person who is no administrator: nothing to try again.
    if (got.status === 'denied') return { read: { status: 'refused' }, retry: undefined }
    if (got.status === 'failed')
      return { read: { status: 'failed', since: null }, retry: got.retry }
    return {
      read: got.stale
        ? { status: 'failed', since: got.data.at }
        : { status: 'ok', told: got.data.told },
      retry: undefined,
    }
  }, [got])
}
