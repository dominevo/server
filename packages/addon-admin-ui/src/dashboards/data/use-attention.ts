/**
 * What needs a hand, read for a tile (planning#1667): the families it shows, judged by the hub at
 * the tile's own battery threshold. What was read before is not kept as true once the hub stops
 * answering: the tile says since when it was not read. No web here: this file is part of both.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  type AttentionRead,
  type AttentionShow,
  attentionRowKey,
  familiesOf,
} from '../model/attention'
import { useDashboardHost } from './host'
import { SAFETY_READ_MS } from './safety-read'
import {
  expireSent,
  markSent,
  marksOf,
  nextExpiry,
  settleSent,
  subscribeSent,
  unmarkSent,
} from './sent-rows'
import { useWidgetRead } from './widget-read'

/** The hub compares with a percentage below a full battery. */
const MAX_PERCENT = 99

export interface Attention {
  readonly read: AttentionRead
  /** The rows marked as replaced on this hub: waiting for the device, and not confirmed in time. */
  readonly sent: ReadonlySet<string>
  readonly unconfirmed: ReadonlySet<string>
  /** After the yes to the question, for a row of this hub. */
  readonly markSent: (key: string) => void
  /** The hub did not say yes. */
  readonly unmarkSent: (key: string) => void
  /** Reads again; absent while the first read is on its way. */
  readonly retry: (() => void) | undefined
}

/** `live` false: nothing is asked of the hub, as where the tile is only a picture of itself. */
export function useAttention(
  show: AttentionShow,
  batteryPercent: number | undefined,
  live = true,
): Attention {
  const host = useDashboardHost()
  const client = host.useHub()
  const { language } = host
  const families = useMemo(() => familiesOf(show), [show])
  const got = useWidgetRead({
    key: ['attention', families.join(','), batteryPercent ?? null, language],
    everyMs: SAFETY_READ_MS,
    enabled: live,
    read: async () => ({
      answer: await client.deviceTiles.getDeviceAttention.query({
        families: [...families],
        ...(batteryPercent !== undefined && {
          batteryPercent: Math.min(batteryPercent, MAX_PERCENT),
        }),
        locale: language,
      }),
      at: Date.now(),
    }),
  })
  const { hubKey } = host
  const now = useCallback(() => marksOf(hubKey), [hubKey])
  const marked = useSyncExternalStore(subscribeSent, now, now)
  const answer = got.status === 'ok' ? got.data.answer : undefined
  useEffect(() => {
    if (answer === undefined) return
    settleSent(hubKey, (key) => {
      const family = families.find((one) => key.startsWith(`${one}:`))
      // Of a family this tile does not read: somebody else's to drop.
      if (family === undefined) return 'unknown'
      const told = answer.families[family]
      if (told?.state !== 'read' || told.total > told.rows.length) return 'unknown'
      return told.rows.some((row) => attentionRowKey(family, row) === key) ? 'there' : 'gone'
    })
  }, [answer, families, hubKey])
  // A device that has not reported in time: the row stops saying "sent" at that moment, not at the next read.
  useEffect(() => {
    const at = nextExpiry(hubKey)
    if (at === null) return
    // A timer may fire a moment early: judged at the instant it was set for, so it never misses it.
    const timer = setTimeout(
      () => expireSent(Math.max(at, Date.now())),
      Math.max(0, at - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [hubKey, marked])
  const marks = useMemo(
    () => ({
      sent: marked.sent,
      unconfirmed: marked.unconfirmed,
      markSent: (key: string) => markSent(hubKey, key, Date.now()),
      unmarkSent: (key: string) => unmarkSent(hubKey, key),
    }),
    [marked, hubKey],
  )
  return useMemo<Attention>(() => {
    if (got.status === 'pending') return { read: got, ...marks, retry: undefined }
    if (got.status === 'denied') {
      return { read: { status: 'failed', since: null }, ...marks, retry: undefined }
    }
    if (got.status === 'failed') {
      return { read: { status: 'failed', since: null }, ...marks, retry: got.retry }
    }
    return {
      read: got.stale
        ? { status: 'failed', since: got.data.at }
        : { status: 'ok', answer: got.data.answer },
      ...marks,
      retry: undefined,
    }
  }, [got, marks])
}
