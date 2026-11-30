// @vitest-environment jsdom
/**
 * The live info of a device keeps its 5 s poll (a provider's contribution can
 * change with no event) and is refreshed sooner only by events about THIS
 * device. It used to follow the fleet-wide telemetry ticks unscoped, which
 * refetched the aggregate once a second for every camera in the system.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import { EventCategory } from '@dominevo/types'

const DEVICE = 7

const seen = vi.hoisted(() => {
  const aggregateOptions: unknown[] = []
  return {
    aggregateOptions,
    invalidation: vi.fn(
      (_path: readonly unknown[], _categories: readonly string[], _options?: unknown) => ({
        pending: false,
        refreshNow: () => {},
      }),
    ),
  }
})

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useEventInvalidation: seen.invalidation,
    useDeviceManagerGetDeviceAggregate: (_input: unknown, options?: unknown) => {
      seen.aggregateOptions.push(options)
      return { data: undefined, isLoading: false }
    },
  }
})

import { DeviceLiveInfoSection } from '../DeviceLiveInfoSection'

describe('DeviceLiveInfoSection — live refresh', () => {
  beforeEach(() => {
    seen.invalidation.mockClear()
    seen.aggregateOptions.length = 0
  })

  it('keeps the 5 s poll of the aggregate', () => {
    render(<DeviceLiveInfoSection deviceId={DEVICE} />)
    expect(seen.aggregateOptions).toEqual([{ enabled: true, refetchInterval: 5_000 }])
  })

  it('follows events for this device only, the telemetry ticks included', () => {
    render(<DeviceLiveInfoSection deviceId={DEVICE} />)

    expect(seen.invalidation).toHaveBeenCalledTimes(1)
    const call = seen.invalidation.mock.calls[0]
    if (call === undefined) throw new Error('the aggregate follows no event')
    const [path, categories, options] = call
    expect(path).toEqual(['deviceManager', 'getDeviceAggregate'])
    expect(categories).toContain(EventCategory.DeviceStateChanged)
    expect(categories).toContain(EventCategory.PipelineCameraMetricsSnapshot)
    expect(categories).toContain(EventCategory.StreamBrokerMetricsSnapshot)
    expect(options).toMatchObject({ deviceId: DEVICE, input: { deviceId: DEVICE }, enabled: true })
  })
})
