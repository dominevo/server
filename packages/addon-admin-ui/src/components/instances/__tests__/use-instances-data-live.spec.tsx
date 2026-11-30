// @vitest-environment jsdom
/**
 * The instance panel refetches who provides a capability and the addon list on
 * an addon coming, going, dying (a runner crash, its node going or coming
 * back) or being rebound, and the holders on an instance created / deleted /
 * updated. The provider lists keep their poll: a capability registering with
 * the hub announces nothing. The holders' own instance lists keep
 * their poll, because an instance's status follows probes that announce nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { act } from 'react'
import { EventCategory } from '@dominevo/types'

import { makeLiveEventHarness, type LiveEventHarness } from '../../../test-setup/live-event-harness'
import { HOLDER_QUERY_KEY, useInstancesData } from '../use-instances-data'

// The generated tRPC hooks need a tRPC context; the subject here is the event
// binding, so the two list queries answer nothing and are not the point.
const providerListOptions = vi.hoisted(() => ({ seen: [] as unknown[] }))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...original,
    useAddonsList: () => ({ data: undefined, error: null, status: 'pending' }),
    useAddonsListCapabilityProviders: (_input: unknown, options: unknown) => {
      providerListOptions.seen.push(options)
      return { data: undefined, error: null, status: 'pending' }
    },
  }
})

let h: LiveEventHarness

beforeEach(() => {
  vi.useFakeTimers()
  h = makeLiveEventHarness()
})

afterEach(() => {
  vi.useRealTimers()
})

const invalidatedKeys = (): readonly unknown[] =>
  h.invalidate.mock.calls.map(([filters]) => filters?.queryKey)

const settle = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('useInstancesData follows events instead of polling the provider lists', () => {
  it.each([
    EventCategory.AddonRunnerFailed,
    EventCategory.ProcessCrashed,
    EventCategory.AddonStopped,
    EventCategory.WorkerOffline,
    EventCategory.WorkerOnline,
    EventCategory.CapabilityBindingChanged,
  ])('%s refetches the provider list and the addon list', (category) => {
    renderHook(() => useInstancesData('broker'), { wrapper: h.wrapper })
    h.invalidate.mockClear()

    h.fire(category, {})
    settle(1_000)

    expect(invalidatedKeys()).toContainEqual([['addons', 'listCapabilityProviders']])
    expect(invalidatedKeys()).toContainEqual([['addons', 'list']])
  })

  it('an instance created, deleted or updated refetches the holders lists', () => {
    renderHook(() => useInstancesData('broker'), { wrapper: h.wrapper })
    h.invalidate.mockClear()

    h.fire(EventCategory.IntegrationInstancesChanged, { addonId: 'x', instanceId: 'i' })
    settle(1_000)

    expect(invalidatedKeys()).toContainEqual([HOLDER_QUERY_KEY])
  })

  it('keeps the provider-list poll: a capability registering announces nothing', () => {
    providerListOptions.seen.length = 0
    renderHook(() => useInstancesData('broker'), { wrapper: h.wrapper })

    expect(providerListOptions.seen).toContainEqual({ refetchInterval: 5_000 })
  })
})
