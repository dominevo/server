import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHeroLiveRefresh } from '../use-hero-live-refresh'

const push = vi.hoisted(() => ({ listeners: new Set<() => void>() }))

vi.mock('../../../contexts/system-context', () => ({ useTrpcClient: () => ({}) }))
vi.mock('../../../hooks/use-device-proxy', () => {
  const dev = {
    state: {
      fanControl: {
        subscribe: (listener: () => void) => {
          push.listeners.add(listener)
          return () => push.listeners.delete(listener)
        },
      },
    },
  }
  return { useDeviceProxy: () => dev }
})

function pushState(): void {
  for (const listener of push.listeners) listener()
}

beforeEach(() => {
  vi.useFakeTimers()
  push.listeners.clear()
})
afterEach(() => vi.useRealTimers())

describe('useHeroLiveRefresh', () => {
  it('re-reads once for a burst of pushes while the query is enabled', () => {
    const refetch = vi.fn()
    renderHook(() => useHeroLiveRefresh(1, refetch))
    pushState()
    pushState()
    vi.advanceTimersByTime(1000)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('does not call the hub when the query is disabled, because refetch ignores enabled', () => {
    const refetch = vi.fn()
    renderHook(() => useHeroLiveRefresh(1, refetch, false))
    expect(push.listeners.size).toBe(0)
    pushState()
    vi.advanceTimersByTime(1000)
    expect(refetch).not.toHaveBeenCalled()
  })
})
