// @vitest-environment jsdom
/**
 * The instance panel no longer polls who provides a capability or the addon
 * list behind the names: an addon coming, going, dying (a runner crash, its
 * node going away) or being rebound, and an instance created / deleted /
 * updated, each refetch what they change. The holders' own instance lists keep
 * their poll, because an instance's status follows probes that announce nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { act } from 'react'
import { EventCategory } from '@dominevo/types'
import { LIVE_REFRESH_SAFETY_NET_MS } from '@dominevo/ui-library'

import { makeLiveEventHarness, type LiveEventHarness } from '../../../test-setup/live-event-harness'
import { HOLDER_QUERY_KEY, useInstancesData } from '../use-instances-data'

// The generated tRPC hooks need a tRPC context; the subject here is the event
// binding, so the two list queries answer nothing and are not the point.
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...original,
    useAddonsList: () => ({ data: undefined, error: null, status: 'pending' }),
    useAddonsListCapabilityProviders: () => ({ data: undefined, error: null, status: 'pending' }),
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

  it('a dropped event is covered by the safety net', () => {
    renderHook(() => useInstancesData('broker'), { wrapper: h.wrapper })
    h.invalidate.mockClear()

    settle(LIVE_REFRESH_SAFETY_NET_MS)

    expect(invalidatedKeys()).toContainEqual([['addons', 'listCapabilityProviders']])
    expect(invalidatedKeys()).toContainEqual([['addons', 'list']])
  })
})
