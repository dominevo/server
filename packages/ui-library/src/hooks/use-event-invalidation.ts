/**
 * useEventInvalidation — subscribe to one or more EventBus categories
 * over the unified `System.subscribeEvent` push channel and invalidate
 * a React Query cache prefix when any of them fires.
 *
 * Lets callers drop their `refetchInterval` polling: the cache is kept
 * fresh by server-pushed events instead of timer-driven refetches. The
 * hook is a no-op when the WebSocket isn't available (e.g. during
 * initial reconnection) — the caller is free to keep a long
 * `staleTime` so React Query still serves the last good snapshot.
 *
 * Input shape — pass the tRPC procedure path directly:
 *   ✔ `['integrations']`              → invalidates every `integrations.*`
 *   ✔ `['deviceManager', 'listAll']`  → invalidates that one query
 *
 * The hook wraps the path into the `[[...path], ...]` form that
 * @tanstack/react-query + @trpc/react-query use under the hood —
 * passing a flat `['integrations']` to `invalidateQueries` directly
 * would never match the actual tRPC key
 * `[['integrations', 'list'], { input, type }]`. Caller doesn't have
 * to know about the wrap.
 *
 * Reconnect resilience: when `System.reconnect()` rebuilds the
 * underlying wsClient + tRPC client, the System reference doesn't
 * change — but `connectionVersion` bumps. We listen via
 * `subscribeConnectionEvents` so the subscription effect re-runs
 * against the freshly-rebuilt tRPC client.
 *
 * Lives in `@dominevo/ui-library` (not in admin-ui's hooks folder)
 * because addon widget bundles reach for it through the shared library.
 *
 * ## Replacing a poll
 *
 * The third argument carries what a caller needs to DROP its
 * `refetchInterval`:
 *
 * - `deviceId` — an event that names another device is ignored. One that
 *   names no device at all still invalidates.
 * - `input` — narrow the invalidation to the query called with that input.
 * - `debounceMs` — the trailing window (default 1 s).
 * - `safetyNetMs` — events are telemetry and may be dropped, so a caller
 *   with no poll of its own asks for a slow periodic invalidation
 *   ({@link LIVE_REFRESH_SAFETY_NET_MS}).
 * - `enabled` — false does nothing at all (no id yet, a tab not shown).
 * - `paused` — the caller holds refreshes back (an open draft, a list being
 *   read); `pending` says one is owed, and it is paid on resume or by
 *   `refreshNow()`.
 *
 * And for every caller: a hidden document fetches nothing. Whatever arrived
 * meanwhile is paid as ONE invalidation when the document is visible again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSystem } from '../contexts/system-context.js'

/** Trailing coalesce for event-driven invalidation — see the comment inside. */
const EVENT_INVALIDATION_COALESCE_MS = 1_000

/**
 * The slow periodic invalidation of a query that is otherwise kept fresh by
 * events. An event may be dropped, so "never" is not an option; this bounds
 * how long a missed one can leave the page stale.
 */
export const LIVE_REFRESH_SAFETY_NET_MS = 60_000

export type EventInvalidationKeyShape = 'trpc' | 'raw'

export interface EventInvalidationOptions {
  /** Ignore an event whose payload names another device. */
  readonly deviceId?: number
  /** Narrow a tRPC invalidation to the query called with this input. */
  readonly input?: unknown
  /** Trailing window an event burst collapses into. Default 1 s. */
  readonly debounceMs?: number
  /** Invalidate this often with no event at all. Off unless given. */
  readonly safetyNetMs?: number
  /** Hold invalidations back; the owed one is paid when this goes false. */
  readonly paused?: boolean
  /** Invalidate once when the subscription is established. Default true. */
  readonly initial?: boolean
  /**
   * `'trpc'` (default): `queryKey` is a procedure path and is wrapped into
   * the shape tRPC keys its queries with. `'raw'`: used as given.
   */
  readonly keyShape?: EventInvalidationKeyShape
  /** False subscribes to nothing and invalidates nothing. Default true. */
  readonly enabled?: boolean
}

export interface EventInvalidationHandle {
  /** An invalidation arrived while `paused` and has not been applied. */
  readonly pending: boolean
  /** Apply an invalidation now, paused or not. */
  readonly refreshNow: () => void
}

function numericDeviceId(holder: unknown, key: 'deviceId' | 'id'): number | undefined {
  if (typeof holder !== 'object' || holder === null || !(key in holder)) return undefined
  const value: unknown = Reflect.get(holder, key)
  return typeof value === 'number' ? value : undefined
}

/**
 * The device an event is about: its payload's `deviceId`, else a `device`
 * source's id. `undefined` when it names none.
 */
function eventDeviceId(event: unknown): number | undefined {
  if (typeof event !== 'object' || event === null) return undefined
  const fromData = 'data' in event ? numericDeviceId(event.data, 'deviceId') : undefined
  if (fromData !== undefined) return fromData
  if (!('source' in event)) return undefined
  const source: unknown = event.source
  if (typeof source !== 'object' || source === null || !('type' in source)) return undefined
  return source.type === 'device' ? numericDeviceId(source, 'id') : undefined
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function buildQueryKey(
  keyJson: string,
  inputJson: string | undefined,
  keyShape: EventInvalidationKeyShape,
): readonly unknown[] {
  const raw: unknown = JSON.parse(keyJson)
  const path: readonly unknown[] = Array.isArray(raw) ? raw : []
  if (keyShape === 'raw') return path
  // Wrap once: tRPC keys queries as `[[<router>, <proc>], {input, type}]`
  // so the React-Query prefix we need is `[[<router>, ...]]`. Idempotent —
  // a caller that already wrapped (`[['x']]`) is passed through.
  const alreadyWrapped = path.length === 1 && Array.isArray(path[0])
  const wrapped = alreadyWrapped ? path : [path]
  if (inputJson === undefined) return wrapped
  const input: unknown = JSON.parse(inputJson)
  return [...wrapped, { input }]
}

export function useEventInvalidation(
  queryKey: readonly unknown[],
  categories: readonly string[],
  options?: EventInvalidationOptions,
): EventInvalidationHandle {
  const system = useSystem()
  const queryClient = useQueryClient()
  const deviceId = options?.deviceId
  const debounceMs = options?.debounceMs ?? EVENT_INVALIDATION_COALESCE_MS
  const safetyNetMs = options?.safetyNetMs
  const initial = options?.initial !== false
  const keyShape = options?.keyShape ?? 'trpc'
  const paused = options?.paused === true
  const enabled = options?.enabled !== false
  // Mirrors the SDK's `connectionVersion` — bump on every new
  // `'connected'` transition so the subscription effect below re-runs
  // and re-binds to the freshly-rebuilt tRPC client.
  const [tick, setTick] = useState<number>(system.connectionVersion)

  useEffect(() => {
    return system.subscribeConnectionEvents((state, version) => {
      if (state === 'connected') setTick(version)
    })
  }, [system])

  // Stable joined key so the effect only re-subscribes when the category
  // set actually changes — passing a new array literal each render
  // (common in callers) shouldn't tear down + rebuild the subscription.
  const key = categories.join('|')
  // Stable JSON of queryKey / input for the same reason.
  const keyJson = JSON.stringify(queryKey)
  const inputJson = options?.input === undefined ? undefined : JSON.stringify(options.input)

  // Read by timers created in an earlier render.
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  // An invalidation that was due while hidden or paused. One flag, not a
  // queue: however many were held back, one refetch pays them all.
  const owedRef = useRef(false)
  const [pending, setPending] = useState(false)

  const invalidateNow = useCallback((): void => {
    owedRef.current = false
    setPending(false)
    void queryClient.invalidateQueries({ queryKey: buildQueryKey(keyJson, inputJson, keyShape) })
  }, [queryClient, keyJson, inputJson, keyShape])

  /** Invalidate, unless nobody is looking or the caller asked to wait. */
  const apply = useCallback((): void => {
    if (isDocumentHidden()) {
      owedRef.current = true
      return
    }
    if (pausedRef.current) {
      owedRef.current = true
      setPending(true)
      return
    }
    invalidateNow()
  }, [invalidateNow])

  useEffect(() => {
    if (!enabled) return undefined
    const subs: Array<() => void> = []
    // COALESCE WINDOW. The stream-broker emits metrics-snapshot at ~1 Hz PER
    // BROKER — 60-80 events/s on a 27-camera fleet — and this hook used to
    // invalidate (→ refetch) once per event: ~70 refetches/s of listClients
    // while the panel was open. Warm, the runner answers in ms and it merely
    // wasted cycles; during a boot it cannot answer, every refetch parked
    // 60 s server-side, and ONE open admin tab produced 2 028 UDS timeouts in
    // 5 minutes (measured, 2026-08-19) — a self-feeding storm that also
    // queued unrelated boot reads for 131 s. Trailing, so the last event of a
    // burst still lands; the UI freshness cost is ≤ the window. A fixed
    // window, not a reset-per-event debounce: a steady drip must not push
    // the invalidation out forever.
    let openWindow: ReturnType<typeof setTimeout> | null = null
    const onEvent = (event: unknown): void => {
      if (deviceId !== undefined) {
        const about = eventDeviceId(event)
        if (about !== undefined && about !== deviceId) return
      }
      if (openWindow !== null) return
      openWindow = setTimeout(() => {
        openWindow = null
        apply()
      }, debounceMs)
    }

    // Trigger an initial invalidation so the cache refetches the
    // moment the subscription is established. Without this, server
    // events fired between the page mount and the WS subscribe (or
    // during a post-login client recreation) leave the cache stale —
    // the operator sees old data until a fresh event eventually fires.
    // Immediate on purpose: mount freshness must not pay the window.
    if (initial) invalidateNow()

    for (const category of key.split('|')) {
      if (!category) continue
      try {
        subs.push(system.subscribeEvent(category, onEvent))
      } catch {
        // WS not available or transient subscription failure — skip.
      }
    }

    const safetyNet =
      safetyNetMs !== undefined && safetyNetMs > 0 ? setInterval(apply, safetyNetMs) : null

    const onVisibility = (): void => {
      if (!isDocumentHidden() && owedRef.current) apply()
    }
    // A consumer without a DOM (a worker, a server render) has no visibility
    // to follow: it is never hidden, so nothing is ever owed for that reason.
    const visibilityTarget = typeof document === 'undefined' ? null : document
    visibilityTarget?.addEventListener('visibilitychange', onVisibility)

    return () => {
      if (openWindow !== null) clearTimeout(openWindow)
      if (safetyNet !== null) clearInterval(safetyNet)
      visibilityTarget?.removeEventListener('visibilitychange', onVisibility)
      for (const unsub of subs) unsub()
    }
    // `tick` in deps: a System internal reconnect bumps the version,
    // the connection-events listener flips `tick`, this effect re-runs
    // and subscribes against the fresh trpc client.
  }, [system, key, tick, deviceId, debounceMs, safetyNetMs, initial, enabled, apply, invalidateNow])

  // Pay what was held back the moment the caller is done.
  useEffect(() => {
    if (!paused && owedRef.current) apply()
  }, [paused, apply])

  return { pending, refreshNow: invalidateNow }
}
