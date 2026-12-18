// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_FIRST_PUSH_MS } from '../connected/CardStateShell'
import { ConnectedMediaCard } from '../connected/ConnectedMediaCard'

const proxy = vi.hoisted(() => ({ current: null as unknown }))

vi.mock('../../../contexts/system-context', () => ({
  useTrpcClient: () => ({}),
  useOptionalSystem: () => null,
}))
vi.mock('../../../hooks/use-device-proxy', () => ({
  useDeviceProxy: () => proxy.current,
  useDeviceStateSlice: (slice: unknown) => slice,
}))
vi.mock('../connected/use-card-common', () => ({
  useCardCommon: () => ({
    features: [],
    implements: () => false,
    common: {},
    actions: {},
  }),
}))

describe('a connected card with nothing to draw still draws the hero frame', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('a pending proxy is a loading placeholder, never nothing', () => {
    proxy.current = null
    render(<ConnectedMediaCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-loading')).toBeTruthy()
    expect(screen.queryByTestId('dc-state-unavailable')).toBeNull()
  })

  it('a media player without a media-player binding is unavailable at once', () => {
    proxy.current = { state: {} }
    render(<ConnectedMediaCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })

  it('a bound media player waits for its first state, then says there is none', () => {
    proxy.current = { mediaPlayer: {}, state: { mediaPlayer: undefined } }
    render(<ConnectedMediaCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-loading')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })
})
