/**
 * Reads a query of a page again while it is looked at: when one of its devices changes, and when the
 * hub is back. The interval of the query covers an event that got lost.
 */
import { EventCategory } from '@dominevo/types'
import { useLiveEvent } from '@dominevo/ui-library'
import { type QueryKey, type UseQueryResult, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { useConnectionHealth } from '../../hooks/useConnectionHealth'

const EVENT_WINDOW_MS = 400

function numberAt(value: unknown, key: string): number | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const found: unknown = Reflect.get(value, key)
  return typeof found === 'number' ? found : undefined
}

interface ChangeEvent {
  readonly data: unknown
  readonly source: { readonly type: string; readonly id: string | number }
}

/** An event names its device in its data or as its source. */
function changedDevice({ data, source }: ChangeEvent): number | undefined {
  return (
    numberAt(data, 'deviceId') ?? (source.type === 'device' ? numberAt(source, 'id') : undefined)
  )
}

const isHidden = (): boolean => document.visibilityState === 'hidden'

/** One timer at a time: a second call while it waits changes nothing. */
export function useOnceLater(run: () => void, delayMs: number): () => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(run)
  latest.current = run
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
    },
    [],
  )
  return useCallback(() => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      latest.current()
    }, delayMs)
  }, [delayMs])
}

export interface LiveReadOptions {
  readonly queryKey: QueryKey
  readonly read: Pick<UseQueryResult, 'refetch' | 'isFetching'>
  /** The devices whose change shows in what is read. */
  readonly devices: ReadonlySet<number>
}

export interface LiveRead {
  readonly connected: boolean
  readonly reload: () => void
  /** The same, unless the page is hidden: that one reads when it is seen again. */
  readonly reloadIfSeen: () => void
  /** Forgets the read asked while another was on its way. */
  readonly forgetNext: () => void
}

export function useLiveRead({ queryKey, read, devices }: LiveReadOptions): LiveRead {
  const queries = useQueryClient()
  const { refetch, isFetching } = read
  // Asked while a read is on its way: that one may have left too early, so one more follows it. It
  // is never cancelled for the next, or steady changes and a slow hub would never show anything.
  const oneMore = useRef(false)
  const reload = useCallback(() => {
    oneMore.current = queries.isFetching({ queryKey, exact: true }) > 0
    if (!oneMore.current) void refetch({ cancelRefetch: false })
  }, [queries, queryKey, refetch])
  useEffect(() => {
    if (isFetching || !oneMore.current) return
    oneMore.current = false
    // A hidden page reads when it is seen again.
    if (!isHidden()) void refetch({ cancelRefetch: false })
  }, [isFetching, refetch])
  const forgetNext = useCallback(() => {
    oneMore.current = false
  }, [])

  const connected = useConnectionHealth().kind === 'connected'
  const wasConnected = useRef(connected)
  useEffect(() => {
    // What changed while the hub was away told nobody.
    if (connected && !wasConnected.current) reload()
    wasConnected.current = connected
  }, [connected, reload])

  const reloadIfSeen = useCallback(() => {
    if (!isHidden()) reload()
  }, [reload])
  const onChange = useOnceLater(reloadIfSeen, EVENT_WINDOW_MS)
  useLiveEvent(EventCategory.DeviceStateChanged, (event) => {
    const about = changedDevice(event)
    if (about !== undefined && devices.has(about)) onChange()
  })
  return { connected, reload, reloadIfSeen, forgetNext }
}
