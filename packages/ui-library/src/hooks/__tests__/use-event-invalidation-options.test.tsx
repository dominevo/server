// @vitest-environment jsdom
/**
 * The options that let `useEventInvalidation` REPLACE a poll (planning#799):
 * device scoping, a debounce the caller picks, a pause while the document is
 * hidden, a pause the caller owns, and a slow safety net for dropped events
 * (events are telemetry and may be lost).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import React, { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import {
  LIVE_REFRESH_SAFETY_NET_MS,
  useEventInvalidation,
  type EventInvalidationOptions,
} from '../use-event-invalidation.js'
import { SystemProvider } from '../../contexts/system-context.js'

interface FakeEvent {
  readonly data: unknown
  readonly source?: { readonly type: string; readonly id: string | number }
}
type Handler = (event: FakeEvent) => void

function makeSystem() {
  const handlers = new Map<string, Set<Handler>>()
  return {
    connectionVersion: 1,
    subscribeConnectionEvents: () => () => {},
    subscribeEvent: (category: string, cb: Handler) => {
      const set = handlers.get(category) ?? new Set<Handler>()
      set.add(cb)
      handlers.set(category, set)
      return () => set.delete(cb)
    },
    fire(category: string, data?: unknown, source?: FakeEvent['source']) {
      for (const cb of handlers.get(category) ?? []) cb({ data, source })
    },
  }
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  })
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

const KEY = ['deviceManager', 'getDeviceAggregate'] as const
const CATEGORY = 'device.settings-updated'

function mount(
  options: EventInvalidationOptions,
  queryKey: readonly unknown[] = KEY,
  system = makeSystem(),
) {
  const client = new QueryClient()
  const spy = vi.spyOn(client, 'invalidateQueries')
  const view = renderHook(
    (props: EventInvalidationOptions) => useEventInvalidation(queryKey, [CATEGORY], props),
    {
      initialProps: options,
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>
          <SystemProvider system={system as never}>{children}</SystemProvider>
        </QueryClientProvider>
      ),
    },
  )
  return { spy, system, view }
}

const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('useEventInvalidation options', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    setHidden(false)
    vi.useRealTimers()
  })

  it('an event invalidates the tRPC-wrapped key once the debounce closes', () => {
    const { spy, system } = mount({ initial: false, debounceMs: 500 })
    system.fire(CATEGORY)
    advance(499)
    expect(spy).not.toHaveBeenCalled()
    advance(1)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith({ queryKey: [[...KEY]] })
  })

  it('initial: false skips the mount invalidation; the default keeps it', () => {
    expect(mount({ initial: false }).spy).not.toHaveBeenCalled()
    expect(mount({}).spy).toHaveBeenCalledTimes(1)
  })

  it('a burst inside the window costs one invalidation', () => {
    const { spy, system } = mount({ initial: false, debounceMs: 500 })
    for (let i = 0; i < 40; i++) system.fire(CATEGORY)
    advance(2_000)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('deviceId: an event about ANOTHER device is ignored', () => {
    const { spy, system } = mount({ initial: false, deviceId: 7 })
    system.fire(CATEGORY, { deviceId: 8 })
    advance(5_000)
    expect(spy).not.toHaveBeenCalled()
  })

  it('deviceId: an event about this device, or one carrying no device, invalidates', () => {
    const { spy, system } = mount({ initial: false, deviceId: 7 })
    system.fire(CATEGORY, { deviceId: 7 })
    advance(5_000)
    expect(spy).toHaveBeenCalledTimes(1)
    system.fire(CATEGORY, { nodeId: 'hub' })
    advance(5_000)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('deviceId: an event naming the device only by its source is scoped too', () => {
    const { spy, system } = mount({ initial: false, deviceId: 7 })
    system.fire(CATEGORY, { profile: 'main' }, { type: 'device', id: 8 })
    advance(5_000)
    expect(spy).not.toHaveBeenCalled()
    system.fire(CATEGORY, { profile: 'main' }, { type: 'device', id: 7 })
    advance(5_000)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('enabled: false subscribes to nothing and never invalidates', () => {
    const { spy, system } = mount({ enabled: false, safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS })
    system.fire(CATEGORY)
    advance(3 * LIVE_REFRESH_SAFETY_NET_MS)
    expect(spy).not.toHaveBeenCalled()
  })

  it('input narrows the invalidation to the query with that input', () => {
    const { spy, system } = mount({ initial: false, input: { deviceId: 7 } })
    system.fire(CATEGORY)
    advance(5_000)
    expect(spy).toHaveBeenCalledWith({ queryKey: [[...KEY], { input: { deviceId: 7 } }] })
  })

  it("keyShape 'raw' passes a non-tRPC key through untouched", () => {
    const { spy, system } = mount({ initial: false, keyShape: 'raw' }, ['events-feed'])
    system.fire(CATEGORY)
    advance(5_000)
    expect(spy).toHaveBeenCalledWith({ queryKey: ['events-feed'] })
  })

  it('a hidden document defers the invalidation and pays it ONCE when visible again', () => {
    const { spy, system } = mount({ initial: false })
    setHidden(true)
    system.fire(CATEGORY)
    advance(5_000)
    system.fire(CATEGORY)
    advance(5_000)
    expect(spy).not.toHaveBeenCalled()
    setHidden(false)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('becoming visible with nothing owed invalidates nothing', () => {
    const { spy } = mount({ initial: false })
    setHidden(true)
    setHidden(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('the safety net invalidates with no event at all, and not before', () => {
    const { spy } = mount({ initial: false, safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS })
    advance(LIVE_REFRESH_SAFETY_NET_MS - 1)
    expect(spy).not.toHaveBeenCalled()
    advance(1)
    expect(spy).toHaveBeenCalledTimes(1)
    advance(LIVE_REFRESH_SAFETY_NET_MS)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('no safety net unless asked for', () => {
    const { spy } = mount({ initial: false })
    advance(10 * LIVE_REFRESH_SAFETY_NET_MS)
    expect(spy).not.toHaveBeenCalled()
  })

  it('the safety net does not fetch for a hidden document; it is paid on return', () => {
    const { spy } = mount({ initial: false, safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS })
    setHidden(true)
    advance(5 * LIVE_REFRESH_SAFETY_NET_MS)
    expect(spy).not.toHaveBeenCalled()
    setHidden(false)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('paused holds the invalidation, reports it pending, and flushes on resume', () => {
    const { spy, system, view } = mount({ initial: false, paused: true })
    system.fire(CATEGORY)
    advance(5_000)
    expect(spy).not.toHaveBeenCalled()
    expect(view.result.current.pending).toBe(true)
    view.rerender({ initial: false, paused: false })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(view.result.current.pending).toBe(false)
  })

  it('resuming with nothing owed invalidates nothing', () => {
    const { spy, view } = mount({ initial: false, paused: true })
    view.rerender({ initial: false, paused: false })
    expect(spy).not.toHaveBeenCalled()
  })

  it('refreshNow applies an owed refresh while still paused', () => {
    const { spy, system, view } = mount({ initial: false, paused: true })
    system.fire(CATEGORY)
    advance(5_000)
    act(() => view.result.current.refreshNow())
    expect(spy).toHaveBeenCalledTimes(1)
    expect(view.result.current.pending).toBe(false)
  })

  it('unmount cancels an open window', () => {
    const { spy, system, view } = mount({ initial: false })
    system.fire(CATEGORY)
    view.unmount()
    advance(5_000)
    expect(spy).not.toHaveBeenCalled()
  })
})
