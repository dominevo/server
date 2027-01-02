/**
 * What needs a hand, read for a tile (planning#1667): the families it shows, judged by the hub at
 * the tile's own battery threshold. What was read before is not kept as true once the hub stops
 * answering: the tile says since when it was not read. No web here: this file is part of both.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  type AttentionRead,
  type AttentionShow,
  attentionRowKey,
  familiesOf,
} from '../model/attention'
import { useDashboardHost } from './host'
import { SAFETY_READ_MS } from './safety-read'
import { useWidgetRead } from './widget-read'

/** The hub compares with a percentage below a full battery. */
const MAX_PERCENT = 99

/** The rows marked as replaced and not refused, until the hub stops sending them. */
let sent: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

function keep(next: ReadonlySet<string>): void {
  sent = next
  for (const changed of listeners) changed()
}

const subscribe = (changed: () => void): (() => void) => {
  listeners.add(changed)
  return () => void listeners.delete(changed)
}

const sentNow = (): ReadonlySet<string> => sent

export const markSent = (key: string): void => keep(new Set([...sent, key]))

/** The hub did not say yes: the row can be marked again. */
export const unmarkSent = (key: string): void =>
  keep(new Set([...sent].filter((one) => one !== key)))

/** For the specs: nothing was marked. */
export const forgetSent = (): void => keep(new Set())

export interface Attention {
  readonly read: AttentionRead
  readonly sent: ReadonlySet<string>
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
  const marked = useSyncExternalStore(subscribe, sentNow, sentNow)
  const answer = got.status === 'ok' ? got.data.answer : undefined
  // A row the hub no longer sends was done: the same item low again later is a new row.
  useEffect(() => {
    if (answer === undefined || sent.size === 0) return
    const left = [...sent].filter((key) => {
      const family = families.find((one) => key.startsWith(`${one}:`))
      // Of a family this tile does not read: somebody else's to drop.
      if (family === undefined) return true
      const told = answer.families[family]
      if (told?.state !== 'read' || told.total > told.rows.length) return true
      return told.rows.some((row) => attentionRowKey(family, row) === key)
    })
    if (left.length !== sent.size) keep(new Set(left))
  }, [answer, families])
  return useMemo<Attention>(() => {
    if (got.status === 'pending') return { read: got, sent: marked, retry: undefined }
    if (got.status === 'denied') {
      return { read: { status: 'failed', since: null }, sent: marked, retry: undefined }
    }
    if (got.status === 'failed') {
      return { read: { status: 'failed', since: null }, sent: marked, retry: got.retry }
    }
    return {
      read: got.stale
        ? { status: 'failed', since: got.data.at }
        : { status: 'ok', answer: got.data.answer },
      sent: marked,
      retry: undefined,
    }
  }, [got, marked])
}
