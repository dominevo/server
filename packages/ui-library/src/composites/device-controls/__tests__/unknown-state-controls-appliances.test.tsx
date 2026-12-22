// @vitest-environment jsdom
/**
 * planning#1465 (appliances, media, climate, valve) — a bound control with no state keeps
 * its ABSOLUTE commands, draws no number or position that was not read, and an offline
 * device keeps none.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface CapResult {
  cap: unknown
  slice: unknown
  available: boolean
  online: boolean
}
let results: Record<string, CapResult> = {}
let waited = true

vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: (opts: { cap: (d: unknown) => unknown }) => {
    const key = opts.cap(new Proxy({}, { get: (_t, k) => String(k) }))
    return (
      results[String(key)] ?? { cap: undefined, slice: undefined, available: false, online: true }
    )
  },
}))
vi.mock('../../device-card/connected/CardStateShell', () => ({
  useFirstPushWait: () => waited,
}))

import { AcPanel } from '../ac-panel'
import { ClimatePanel } from '../climate-panel'
import { DishwasherInlineControl } from '../dishwasher-control'
import { MediaPlayerPanel } from '../media-player-panel'
import { PetFeederPanel } from '../pet-feeder-panel'
import { ValveHeroCard, ValveInlineControl } from '../valve-control'

/** A tap, then the microtasks the command's settling needs: a single-flight control reopens after it. */
const tap = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(el)
  })
}

const trpc = {} as never
const noSlice = (cap: unknown, online = true): CapResult => ({
  cap,
  slice: undefined,
  available: false,
  online,
})

const fns = {
  setMode: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  previous: vi.fn(),
  next: vi.fn(),
  start: vi.fn(),
  feed: vi.fn(),
  cancelFeed: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  stop: vi.fn(),
  setPosition: vi.fn(),
}

beforeEach(() => {
  for (const fn of Object.values(fns)) {
    fn.mockReset()
    fn.mockResolvedValue(undefined)
  }
  waited = true
  results = {
    climateControl: noSlice({ setMode: fns.setMode }),
    mediaPlayer: noSlice({
      play: fns.play,
      pause: fns.pause,
      previous: fns.previous,
      next: fns.next,
    }),
    dishwasher: noSlice({ start: fns.start, pause: fns.pause }),
    petFeeder: noSlice({ feed: fns.feed, cancelFeed: fns.cancelFeed }),
    valve: noSlice({
      open: fns.open,
      close: fns.close,
      stop: fns.stop,
      setPosition: fns.setPosition,
    }),
  }
})

describe('an unknown state keeps the absolute commands (planning#1465)', () => {
  it('ac and climate panels: Turn on / Turn off through setMode, no steppers', async () => {
    for (const Panel of [AcPanel, ClimatePanel]) {
      fns.setMode.mockClear()
      const view = render(<Panel trpc={trpc} deviceId={1} features={[]} layout="compact" />)
      expect(screen.queryByLabelText('Increase target')).toBeNull()
      await tap(screen.getAllByLabelText('Turn on').at(0) as HTMLElement)
      await tap(screen.getAllByLabelText('Turn off').at(0) as HTMLElement)
      expect(fns.setMode.mock.calls).toEqual([[{ mode: 'auto' }], [{ mode: 'off' }]])
      view.unmount()
    }
  })

  it('media player: previous, play, pause, next, and no toggle guessed from a state', async () => {
    render(<MediaPlayerPanel trpc={trpc} deviceId={1} features={[]} layout="compact" />)
    expect(screen.getByTestId('media-player-unknown')).toBeTruthy()
    await tap(screen.getByTestId('media-player-play'))
    await tap(screen.getByTestId('media-player-pause'))
    await tap(screen.getByTestId('media-player-previous'))
    await tap(screen.getByTestId('media-player-next'))
    expect(fns.play).toHaveBeenCalledTimes(1)
    expect(fns.pause).toHaveBeenCalledTimes(1)
    expect(fns.previous).toHaveBeenCalledTimes(1)
    expect(fns.next).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('Volume')).toBeNull()
  })

  it('dishwasher: Start and Pause stay', async () => {
    render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    await tap(screen.getByLabelText('Start'))
    await tap(screen.getByLabelText('Pause'))
    expect(fns.start).toHaveBeenCalledTimes(1)
    expect(fns.pause).toHaveBeenCalledTimes(1)
  })

  it('pet feeder: Feed and Cancel stay, no bowl level is drawn', () => {
    render(<PetFeederPanel trpc={trpc} deviceId={1} features={[]} layout="compact" />)
    fireEvent.click(screen.getByTestId('pet-feeder-feed'))
    fireEvent.click(screen.getByTestId('pet-feeder-cancel'))
    expect(fns.feed).toHaveBeenCalledTimes(1)
    expect(fns.cancelFeed).toHaveBeenCalledTimes(1)
  })

  it('valve: Open / Stop / Close are enabled with no slice and no position slider is drawn', () => {
    render(<ValveHeroCard trpc={trpc} deviceId={1} features={['valve-positionable'] as never} />)
    expect(screen.queryByLabelText('Position')).toBeNull()
    fireEvent.click(screen.getByLabelText('Open'))
    fireEvent.click(screen.getByLabelText('Close'))
    expect(fns.open).toHaveBeenCalledTimes(1)
    expect(fns.close).toHaveBeenCalledTimes(1)
    render(<ValveInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getAllByLabelText('Stop').every((b) => !(b as HTMLButtonElement).disabled)).toBe(
      true,
    )
  })

  it('an offline device keeps no command', () => {
    results.climateControl = noSlice({ setMode: fns.setMode }, false)
    results.valve = noSlice({ open: fns.open, close: fns.close, stop: fns.stop }, false)
    render(<AcPanel trpc={trpc} deviceId={1} features={[]} layout="compact" />)
    expect((screen.getByLabelText('Turn on') as HTMLButtonElement).disabled).toBe(true)
    render(<ValveInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect((screen.getByLabelText('Open') as HTMLButtonElement).disabled).toBe(true)
  })

  it('draws nothing within the first-push wait', () => {
    waited = false
    const view = render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(view.container.firstChild).toBeNull()
  })
})
