// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIMATE_FIXTURES } from '../__fixtures__/climate'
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
    common: { ...CLIMATE_FIXTURES[0]?.model.common, consumables: null, supply: null },
    actions: {},
  }),
}))

const IDLE = {
  state: 'idle',
  source: '',
  currentMedia: null,
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  volumeLevel: 10,
  isMuted: false,
  availableSources: [],
  stateSource: 'reported',
  assumedFields: [],
  lastChangedAt: 1,
}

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

  it('a bound media player waits for its first state, then draws the card as unknown', () => {
    proxy.current = { mediaPlayer: {}, state: { mediaPlayer: undefined } }
    render(<ConnectedMediaCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-loading')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.queryByTestId('dc-state-unavailable')).toBeNull()
    expect(screen.getByText('State unknown')).toBeTruthy()
  })

  it('a bound media player the viewer may not actuate keeps the unavailable card', () => {
    proxy.current = { mediaPlayer: {}, state: { mediaPlayer: undefined } }
    render(<ConnectedMediaCard deviceId={1} canActuate={false} />)
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })

  it('a proxy that never arrives is unavailable once the wait is over', () => {
    proxy.current = null
    render(<ConnectedMediaCard deviceId={1} />)
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })

  it('a slice arriving after the wait switches back to the real card', () => {
    proxy.current = { mediaPlayer: {}, state: { mediaPlayer: undefined } }
    const view = render(<ConnectedMediaCard deviceId={1} />)
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.getByText('State unknown')).toBeTruthy()
    proxy.current = { mediaPlayer: {}, state: { mediaPlayer: IDLE } }
    view.rerender(<ConnectedMediaCard deviceId={1} />)
    expect(screen.queryByText('State unknown')).toBeNull()
    expect(screen.queryByTestId('dc-state-loading')).toBeNull()
  })

  it('another device starts its own wait', () => {
    proxy.current = null
    const view = render(<ConnectedMediaCard deviceId={1} />)
    act(() => {
      vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
    })
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
    view.rerender(<ConnectedMediaCard deviceId={2} />)
    expect(screen.getByTestId('dc-state-loading')).toBeTruthy()
  })
})
