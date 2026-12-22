// @vitest-environment jsdom
/**
 * planning#1465 review — a known slice keeps what it drew before (a cover with no position
 * still has its slider), a slice whose main value is null is as unknown as no slice, a
 * refusal reaches the operator as the readable alert, and a second tap while a command is
 * in flight sends nothing.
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
const alertSpy = vi.fn().mockResolvedValue(undefined)

vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: (opts: { cap: (d: unknown) => unknown }) => {
    const key = opts.cap(new Proxy({}, { get: (_t, k) => String(k) }))
    return (
      results[String(key)] ?? { cap: undefined, slice: undefined, available: false, online: true }
    )
  },
}))
vi.mock('../../device-card/connected/CardStateShell', () => ({
  useFirstPushWait: () => true,
}))
vi.mock('../../confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../confirm-dialog')>()),
  useAlertIfAvailable: () => alertSpy,
}))

import { AlarmHeroCard } from '../alarm-hero-card'
import { CoverHeroCard } from '../cover-hero-card'
import { CoverPanel } from '../cover-panel'
import { DishwasherInlineControl } from '../dishwasher-control'
import { FanHeroCard } from '../fan-hero-card'
import { HeaterHeroCard } from '../heater-control'
import { LightHeroCard } from '../light-hero-card'
import { LockPanel } from '../lock-panel'
import { MediaPlayerPanel } from '../media-player-panel'
import { SwitchPanel } from '../switch-panel'

const trpc = {} as never
const noSlice = (cap: unknown): CapResult => ({
  cap,
  slice: undefined,
  available: false,
  online: true,
})
const withSlice = (cap: unknown, slice: unknown): CapResult => ({
  cap,
  slice,
  available: true,
  online: true,
})

const setState = vi.fn()
const lock = vi.fn()
const unlock = vi.fn()
const start = vi.fn()
const arm = vi.fn()
const previous = vi.fn()
const next = vi.fn()
const play = vi.fn()

const tap = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(el)
  })
}

beforeEach(() => {
  for (const fn of [setState, lock, unlock, start, arm, previous, next, play, alertSpy]) {
    fn.mockReset()
    fn.mockResolvedValue(undefined)
  }
  results = {}
})

describe('a known slice with no position keeps its sliders', () => {
  const cover = withSlice(
    {
      open: vi.fn(),
      close: vi.fn(),
      stop: vi.fn(),
      setPosition: vi.fn(),
      setTiltPosition: vi.fn(),
    },
    { state: 'open', position: null, tiltPosition: null, lastChangedAt: 0 },
  )

  it('cover hero: position and tilt sliders are drawn', () => {
    results.cover = cover
    render(
      <CoverHeroCard trpc={trpc} deviceId={1} features={['cover-positionable', 'cover-tilt']} />,
    )
    expect(screen.getAllByLabelText('Position').length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Tilt position')).toBeTruthy()
  })

  it('cover panel (full layout): the position slider is drawn', () => {
    results.cover = cover
    render(<CoverPanel trpc={trpc} deviceId={1} layout="full" features={['cover-positionable']} />)
    expect(screen.getByLabelText('Position')).toBeTruthy()
  })
})

describe('a slice whose main value is null is unknown, not off', () => {
  beforeEach(() => {
    results.switch = withSlice({ setState }, { on: null, lastChangedAt: 0 })
    results.fanControl = noSlice({})
    results.timedRun = noSlice(undefined)
  })

  it('switch table row: no toggle, absolute On and Off', async () => {
    render(<SwitchPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    expect(screen.queryByRole('switch')).toBeNull()
    await tap(screen.getByTestId('switch-panel-on'))
    expect(setState).toHaveBeenCalledWith({ on: true })
  })

  it('fan, light and heater hero cards: unknown view, no toggle', () => {
    for (const [El, id] of [
      [FanHeroCard, 'fan-hero-on'],
      [LightHeroCard, 'light-hero-on'],
      [HeaterHeroCard, 'heater-hero-on'],
    ] as const) {
      const view = render(<El trpc={trpc} deviceId={1} features={[]} />)
      expect(screen.getByText('State unknown')).toBeTruthy()
      expect(screen.getByTestId(id)).toBeTruthy()
      expect(screen.queryByRole('switch')).toBeNull()
      view.unmount()
    }
  })

  it('a command in flight blocks a second one while the slice is present', () => {
    setState.mockReturnValue(new Promise(() => undefined))
    render(<SwitchPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    fireEvent.click(screen.getByTestId('switch-panel-on'))
    fireEvent.click(screen.getByTestId('switch-panel-off'))
    expect(setState).toHaveBeenCalledTimes(1)
  })
})

describe('commands offered without a state fit what the device declares', () => {
  it('media player: previous and next follow the declared features', () => {
    results.mediaPlayer = noSlice({ play, previous, next, pause: vi.fn() })
    const declared = render(
      <MediaPlayerPanel
        trpc={trpc}
        deviceId={1}
        layout="compact"
        features={['media-player-next', 'media-player-power']}
      />,
    )
    expect(screen.queryByTestId('media-player-previous')).toBeNull()
    expect(screen.getByTestId('media-player-next')).toBeTruthy()
    declared.unmount()
    render(<MediaPlayerPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    expect(screen.getByTestId('media-player-previous')).toBeTruthy()
    expect(screen.getByTestId('media-player-next')).toBeTruthy()
  })
})

describe('a refusal reaches the operator', () => {
  it('dishwasher with no state: the refusal is shown as the alert', async () => {
    start.mockRejectedValue(new Error('door is open'))
    results.dishwasher = noSlice({ start, pause: vi.fn() })
    render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    await tap(screen.getByLabelText('Start'))
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'door is open' }))
  })

  it('dishwasher with a state: the refusal is shown too', async () => {
    start.mockRejectedValue(new Error('no program'))
    results.dishwasher = withSlice(
      { start, pause: vi.fn(), resume: vi.fn() },
      {
        availability: 'available',
        operationState: 'Ready',
        remoteStartAllowed: true,
        selectedProgram: 'eco',
        doorOpen: false,
      },
    )
    render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    await tap(screen.getByLabelText('Start'))
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'no program' }))
  })
})

describe('a second tap while a command is in flight does nothing', () => {
  const pending = (): Promise<void> => new Promise(() => undefined)

  it('lock panel with no state', () => {
    lock.mockReturnValue(pending())
    results.lockControl = noSlice({ lock, unlock, open: vi.fn() })
    render(<LockPanel trpc={trpc} deviceId={1} layout="full" features={undefined} />)
    fireEvent.click(screen.getByTestId('lock-panel-lock'))
    fireEvent.click(screen.getByTestId('lock-panel-lock'))
    fireEvent.click(screen.getByTestId('lock-panel-unlock'))
    expect(lock).toHaveBeenCalledTimes(1)
    expect(unlock).not.toHaveBeenCalled()
  })

  it('power buttons, dishwasher and alarm with no state', () => {
    setState.mockReturnValue(pending())
    results.switch = noSlice({ setState })
    results.fanControl = noSlice({})
    const fan = render(<FanHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByTestId('fan-hero-on'))
    fireEvent.click(screen.getByTestId('fan-hero-on'))
    expect(setState).toHaveBeenCalledTimes(1)
    fan.unmount()

    start.mockReturnValue(pending())
    results.dishwasher = noSlice({ start, pause: vi.fn() })
    const dish = render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByLabelText('Start'))
    fireEvent.click(screen.getByLabelText('Start'))
    expect(start).toHaveBeenCalledTimes(1)
    dish.unmount()

    arm.mockReturnValue(pending())
    results.alarmPanel = noSlice({ arm, disarm: vi.fn() })
    render(<AlarmHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByLabelText('Away'))
    fireEvent.click(screen.getByLabelText('Home'))
    expect(arm).toHaveBeenCalledTimes(1)
  })
})
