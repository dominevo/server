// @vitest-environment jsdom
/**
 * The device page no longer polls `getDevice` or the camera's assignment, and
 * follows the camera's metrics by event on top of their poll: each binding refetches on the events that change it, for THIS device
 * only. The aggregate keeps its poll and is only made faster by events.
 * Asserted on real cached queries keyed the way tRPC keys them, so a binding
 * that names the wrong procedure, the wrong event or the wrong device fails.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { act } from 'react'
import { EventCategory } from '@dominevo/types'
import { LIVE_REFRESH_SAFETY_NET_MS } from '@dominevo/ui-library'

import { makeLiveEventHarness, type LiveEventHarness } from '../../test-setup/live-event-harness'
import {
  DEVICE_AGGREGATE_EVENTS,
  DEVICE_RECORD_EVENTS,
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
const METRICS_KEY = key('pipelineRunner', 'getCameraMetrics', { deviceId: DEVICE })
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

  it("the status slice of this device refetches the record: that is where 'online' comes from", () => {
    renderHook(() => useDeviceRecordLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.DeviceStateChanged, {
      deviceId: DEVICE,
      capName: 'device-status',
      slice: { online: false },
    })
    advance(CHANGE_WINDOW_MS)
    expect(stale(DEVICE_KEY)).toBe(true)
    expect(stale(OTHER_DEVICE_KEY)).toBe(false)
  })

  it('follows no category that nothing emits', () => {
    for (const events of [DEVICE_RECORD_EVENTS, DEVICE_AGGREGATE_EVENTS]) {
      expect(events).not.toContain(EventCategory.DeviceUpdated)
    }
    expect(DEVICE_RECORD_EVENTS).not.toContain(EventCategory.DeviceStreamsRegistered)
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
    EventCategory.DeviceStreamsRegistered,
    EventCategory.PipelineCameraMetricsSnapshot,
    EventCategory.StreamBrokerMetricsSnapshot,
  ])('%s on this device refetches its aggregate within a second', (category) => {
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

  it("this camera's 1 Hz telemetry costs one refetch a second, however many events", () => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    for (let second = 0; second < 10; second++) {
      h.fire(EventCategory.PipelineCameraMetricsSnapshot, { deviceId: DEVICE })
      h.fire(EventCategory.StreamBrokerMetricsSnapshot, { deviceId: DEVICE })
      advance(1_000)
    }
    expect(h.invalidate).toHaveBeenCalledTimes(10)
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

  it('adds no timer of its own: the caller kept its poll', () => {
    renderHook(() => useDeviceAggregateLiveRefresh(DEVICE), { wrapper: h.wrapper })
    advance(3 * LIVE_REFRESH_SAFETY_NET_MS)
    expect(h.invalidate).not.toHaveBeenCalled()
  })
})

describe('useCameraAssignmentLiveRefresh', () => {
  it('an announced change refetches the assignment of this camera at once', () => {
    renderHook(() => useCameraAssignmentLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineCameraAssigned, { deviceId: OTHER })
    advance(CHANGE_WINDOW_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(false)
    h.fire(EventCategory.PipelineCameraAssigned, { deviceId: DEVICE })
    advance(CHANGE_WINDOW_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(true)
  })

  it('adds a safety net: the caller dropped its poll', () => {
    renderHook(() => useCameraAssignmentLiveRefresh(DEVICE), { wrapper: h.wrapper })
    advance(LIVE_REFRESH_SAFETY_NET_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(true)
  })

  it('a camera unassigned with no other signal still refetches it', () => {
    renderHook(() => useCameraAssignmentLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineCameraUnassigned, { deviceId: DEVICE })
    advance(CHANGE_WINDOW_MS)
    expect(stale(ASSIGNMENT_KEY)).toBe(true)
  })
})

describe('useCameraMetricsLiveRefresh', () => {
  it.each([
    EventCategory.PipelineCameraMetricsSnapshot,
    EventCategory.PipelineCameraUnassigned,
    EventCategory.PipelineCameraAssigned,
  ])('%s on this camera refetches its metrics', (category) => {
    renderHook(() => useCameraMetricsLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(category, { deviceId: DEVICE })
    advance(3_000)
    expect(stale(METRICS_KEY)).toBe(true)
  })

  it.each([
    EventCategory.AddonRunnerFailed,
    EventCategory.ProcessCrashed,
    EventCategory.WorkerOffline,
  ])('%s names no device and still refetches: the runner went away', (category) => {
    renderHook(() => useCameraMetricsLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(category, { runnerId: 'detection' })
    advance(3_000)
    expect(stale(METRICS_KEY)).toBe(true)
  })

  it("another camera's snapshot costs nothing", () => {
    renderHook(() => useCameraMetricsLiveRefresh(DEVICE), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineCameraMetricsSnapshot, { deviceId: OTHER })
    advance(10_000)
    expect(stale(METRICS_KEY)).toBe(false)
  })

  it('adds no timer of its own: the caller kept its poll', () => {
    renderHook(() => useCameraMetricsLiveRefresh(DEVICE), { wrapper: h.wrapper })
    advance(LIVE_REFRESH_SAFETY_NET_MS)
    expect(stale(METRICS_KEY)).toBe(false)
  })
})
