// @vitest-environment jsdom
/**
 * The device pages no longer poll `getDevice` / `getDeviceAggregate` / the
 * camera's assignment and metrics: these bindings refetch them on the events
 * that change them, for THIS device only. Asserted on real cached queries
 * keyed the way tRPC keys them, so a binding that names the wrong procedure,
 * the wrong event or the wrong device fails here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { act } from 'react'
import { EventCategory } from '@dominevo/types'
import { LIVE_REFRESH_SAFETY_NET_MS } from '@dominevo/ui-library'

import { makeLiveEventHarness, type LiveEventHarness } from '../../test-setup/live-event-harness'
import {
  CAMERA_METRICS_WINDOW_MS,
  DEVICE_TICK_WINDOW_MS,
  useCameraAssignmentLiveRefresh,
  useCameraMetricsLiveRefresh,
  useDeviceAggregateLiveRefresh,
  useDeviceRecordLiveRefresh,
} from '../use-device-live-refresh'

const DEVICE = 7
const OTHER = 8
const CHANGE_WINDOW_MS = 1_000

type TrpcKey = readonly [readonly string[], { readonly input: unknown; readonly type: 'query' }]

const key = (router: string, proc: string, input: unknown): TrpcKey => [
  [router, proc],
  { input, type: 'query' },
]

const DEVICE_KEY = key('deviceManager', 'getDevice', { deviceId: DEVICE })
const OTHER_DEVICE_KEY = key('deviceManager', 'getDevice', { deviceId: OTHER })
const AGGREGATE_KEY = key('deviceManager', 'getDeviceAggregate', { deviceId: DEVICE })
const OTHER_AGGREGATE_KEY = key('deviceManager', 'getDeviceAggregate', { deviceId: OTHER })
const ASSIGNMENT_KEY = key('pipelineOrchestrator', 'getPipelineAssignment', { deviceId: DEVICE })
// The header routes the metrics read to the assigned node: the input carries more than the id.
const METRICS_KEY = key('pipelineRunner', 'getCameraMetrics', { deviceId: DEVICE, nodeId: 'n1' })
const ALL_KEYS = [
  DEVICE_KEY,
  OTHER_DEVICE_KEY,
  AGGREGATE_KEY,
  OTHER_AGGREGATE_KEY,
  ASSIGNMENT_KEY,
  METRICS_KEY,
]

let h: LiveEventHarness

const stale = (k: TrpcKey): boolean => h.client.getQueryState(k)?.isInvalidated === true
const reseed = (): void => {
  for (const k of ALL_KEYS) h.client.setQueryData(k, { seeded: true })
}
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  h = makeLiveEventHarness()
  reseed()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useDeviceRecordLiveRefresh', () => {
  it('a settings write on this device refetches its record, and only its record', () => {
    renderHook(() => useDeviceRecordLiveRefresh(DEVICE), { wrapper: h.wrapper })
    expect(h.invalidate).not.toHaveBeenCalled()

    h.fire(EventCategory.DeviceSettingsUpdated, { deviceId: DEVICE, keys: ['host'] })
    advance(CHANGE_WINDOW_MS)

    expect(stale(DEVICE_KEY)).toBe(true)
    expect(stale(OTHER_DEVICE_KEY)).toBe(false)
    expect(stale(AGGREGATE_KEY)).toBe(false)
  })

  it("another device's event costs nothing", () => {
    renderHook(() => useDeviceRecordLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.DeviceOnline, { deviceId: OTHER })
    advance(10 * CHANGE_WINDOW_MS)
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('with no event at all the safety net still refetches', () => {
    renderHook(() => useDeviceRecordLiveRefresh(DEVICE), { wrapper: h.wrapper })
    advance(LIVE_REFRESH_SAFETY_NET_MS - 1)
    expect(stale(DEVICE_KEY)).toBe(false)
    advance(1)
    expect(stale(DEVICE_KEY)).toBe(true)
  })

  it('disabled: no subscription, no safety net', () => {
    renderHook(() => useDeviceRecordLiveRefresh(Number.NaN, { enabled: false }), {
      wrapper: h.wrapper,
    })
    expect(h.subscribed()).toEqual([])
    advance(2 * LIVE_REFRESH_SAFETY_NET_MS)
    expect(h.invalidate).not.toHaveBeenCalled()
  })
})

describe('useDeviceAggregateLiveRefresh', () => {
  it.each([
    EventCategory.DeviceSettingsUpdated,
    EventCategory.DeviceStateChanged,
    EventCategory.DeviceBindingsChanged,
    EventCategory.DeviceOffline,
    EventCategory.PipelineCameraUpdated,
  ])('%s on this device refetches its aggregate within the short window', (category) => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(category, { deviceId: DEVICE })
    advance(CHANGE_WINDOW_MS)
    expect(stale(AGGREGATE_KEY)).toBe(true)
    expect(stale(OTHER_AGGREGATE_KEY)).toBe(false)
  })

  it('a capability binding change names no device and still refetches', () => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.CapabilityBindingChanged, { cap: 'snapshot', nodeId: 'hub' })
    advance(CHANGE_WINDOW_MS)
    expect(stale(AGGREGATE_KEY)).toBe(true)
  })

  it('1 Hz telemetry costs one refetch per tick window, not one per second', () => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    for (let second = 0; second < 10; second++) {
      h.fire(EventCategory.PipelineCameraMetricsSnapshot, { deviceId: DEVICE })
      h.fire(EventCategory.StreamBrokerMetricsSnapshot, { deviceId: DEVICE })
      advance(1_000)
    }
    expect(h.invalidate).toHaveBeenCalledTimes(10_000 / DEVICE_TICK_WINDOW_MS)
  })

  it("another camera's telemetry — the whole fleet ticks — costs nothing", () => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    for (let second = 0; second < 30; second++) {
      h.fire(EventCategory.PipelineCameraMetricsSnapshot, { deviceId: OTHER })
      h.fire(EventCategory.StreamBrokerMetricsSnapshot, { deviceId: OTHER })
      advance(1_000)
    }
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('an unsaved draft holds the refetch back; it is paid when the draft is gone', () => {
    interface Props {
      readonly paused: boolean
    }
    const view = renderHook(
      (props: Props) => useDeviceAggregateLiveRefresh(DEVICE, { paused: props.paused }),
      { initialProps: { paused: true }, wrapper: h.wrapper },
    )
    h.fire(EventCategory.DeviceSettingsUpdated, { deviceId: DEVICE })
    advance(LIVE_REFRESH_SAFETY_NET_MS * 2)
    expect(stale(AGGREGATE_KEY)).toBe(false)

    act(() => view.rerender({ paused: false }))
    expect(stale(AGGREGATE_KEY)).toBe(true)
  })
})

describe('camera pipeline bindings', () => {
  it('an assignment change refetches the assignment of this camera', () => {
    renderHook(() => useCameraAssignmentLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineCameraAssigned, { deviceId: OTHER })
    advance(CHANGE_WINDOW_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(false)
    h.fire(EventCategory.PipelineCameraAssigned, { deviceId: DEVICE })
    advance(CHANGE_WINDOW_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(true)
  })

  it('the metrics read follows the snapshot tick, whatever node it is routed to', () => {
    renderHook(() => useCameraMetricsLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineCameraMetricsSnapshot, { deviceId: DEVICE })
    advance(CAMERA_METRICS_WINDOW_MS - 1)
    expect(stale(METRICS_KEY)).toBe(false)
    advance(1)
    expect(stale(METRICS_KEY)).toBe(true)
  })
})
