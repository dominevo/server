// @vitest-environment jsdom
/**
 * planning#1465 review — a known slice keeps what it drew before (a cover with no position
 * still has its slider), a slice whose main value is null is as unknown as no slice, a
 * refusal reaches the operator as the readable alert, and a second tap while a command is
 * in flight sends nothing.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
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
import { AutomationHeroCard, ScriptHeroCard } from '../script-automation-controls'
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

  it('a command in flight blocks only its own repeat while the slice is present', () => {
    setState.mockReturnValue(new Promise(() => undefined))
    render(<SwitchPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    fireEvent.click(screen.getByTestId('switch-panel-on'))
    fireEvent.click(screen.getByTestId('switch-panel-on'))
    expect(setState).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('switch-panel-off'))
    expect(setState).toHaveBeenCalledTimes(2)
    expect(setState).toHaveBeenLastCalledWith({ on: false })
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

describe('a command in flight blocks only a repeat of itself', () => {
  const pending = (): Promise<void> => new Promise(() => undefined)
  const never = vi.fn()

  interface Row {
    readonly name: string
    readonly setup: () => { first: () => HTMLElement; other: () => HTMLElement }
    readonly spies: () => { first: ReturnType<typeof vi.fn>; other: ReturnType<typeof vi.fn> }
    readonly render: () => ReactElement
  }
  const lockOther = vi.fn()
  const rows: readonly Row[] = [
    {
      name: 'lock panel: Lock then Unlock',
      setup: () => {
        results.lockControl = noSlice({ lock, unlock, open: never })
        return {
          first: () => screen.getByTestId('lock-panel-lock'),
          other: () => screen.getByTestId('lock-panel-unlock'),
        }
      },
      spies: () => ({ first: lock, other: unlock }),
      render: () => <LockPanel trpc={trpc} deviceId={1} layout="full" features={undefined} />,
    },
    {
      name: 'fan hero: On then Off',
      setup: () => {
        results.switch = noSlice({ setState })
        results.fanControl = noSlice({})
        return {
          first: () => screen.getByTestId('fan-hero-on'),
          other: () => screen.getByTestId('fan-hero-off'),
        }
      },
      spies: () => ({ first: setState, other: setState }),
      render: () => <FanHeroCard trpc={trpc} deviceId={1} features={[]} />,
    },
    {
      name: 'dishwasher: Start then Pause',
      setup: () => {
        results.dishwasher = noSlice({ start, pause: lockOther })
        return {
          first: () => screen.getByLabelText('Start'),
          other: () => screen.getByLabelText('Pause'),
        }
      },
      spies: () => ({ first: start, other: lockOther }),
      render: () => <DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />,
    },
    {
      name: 'alarm: Arm then Disarm',
      setup: () => {
        results.alarmPanel = noSlice({ arm, disarm: lockOther })
        return {
          first: () => screen.getByLabelText('Away'),
          other: () => screen.getByLabelText('Disarm'),
        }
      },
      spies: () => ({ first: arm, other: lockOther }),
      render: () => <AlarmHeroCard trpc={trpc} deviceId={1} features={[]} />,
    },
    {
      name: 'media player: Play then Pause',
      setup: () => {
        results.mediaPlayer = noSlice({ play, pause: lockOther, previous, next })
        return {
          first: () => screen.getByTestId('media-player-play'),
          other: () => screen.getByTestId('media-player-pause'),
        }
      },
      spies: () => ({ first: play, other: lockOther }),
      render: () => <MediaPlayerPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />,
    },
    {
      name: 'script: Stop then Run',
      setup: () => {
        results.scriptRunner = noSlice({ stop: lockOther, run: start })
        return {
          first: () => screen.getByTestId('script-stop'),
          other: () => screen.getByTestId('script-run'),
        }
      },
      spies: () => ({ first: lockOther, other: start }),
      render: () => <ScriptHeroCard trpc={trpc} deviceId={1} features={[]} />,
    },
    {
      name: 'automation: Enable then Disable',
      setup: () => {
        results.automationControl = noSlice({ enable: start, disable: lockOther, trigger: never })
        return {
          first: () => screen.getByTestId('automation-enable'),
          other: () => screen.getByTestId('automation-disable'),
        }
      },
      spies: () => ({ first: start, other: lockOther }),
      render: () => <AutomationHeroCard trpc={trpc} deviceId={1} features={[]} />,
    },
  ]

  beforeEach(() => {
    lockOther.mockReset()
    never.mockReset()
  })

  it.each(rows)('$name: the opposite command goes through while the first is pending', (row) => {
    const { first, other } = row.setup()
    const { first: firstSpy, other: otherSpy } = row.spies()
    firstSpy.mockReturnValue(pending())
    otherSpy.mockReturnValue(pending())
    render(row.render())
    fireEvent.click(first())
    fireEvent.click(other())
    const sent = firstSpy === otherSpy ? 2 : 1
    expect(firstSpy).toHaveBeenCalledTimes(sent)
    if (firstSpy !== otherSpy) expect(otherSpy).toHaveBeenCalledTimes(1)
  })

  it.each(rows)('$name: the same command twice sends once', (row) => {
    const { first } = row.setup()
    const { first: firstSpy } = row.spies()
    firstSpy.mockReturnValue(pending())
    render(row.render())
    fireEvent.click(first())
    fireEvent.click(first())
    expect(firstSpy).toHaveBeenCalledTimes(1)
  })

  it('an older refusal is not shown once a newer command was sent', async () => {
    let rejectFirst: (e: Error) => void = () => undefined
    start.mockReturnValue(new Promise((_r, rej) => (rejectFirst = rej)))
    lockOther.mockReturnValue(new Promise(() => undefined))
    results.dishwasher = noSlice({ start, pause: lockOther })
    render(<DishwasherInlineControl trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByLabelText('Start'))
    fireEvent.click(screen.getByLabelText('Pause'))
    await act(async () => {
      rejectFirst(new Error('too late'))
    })
    expect(alertSpy).not.toHaveBeenCalled()
  })
})
