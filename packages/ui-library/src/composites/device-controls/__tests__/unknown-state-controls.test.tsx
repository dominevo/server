// @vitest-environment jsdom
/**
 * planning#1465 — a bound control surface whose state is unknown keeps its
 * commands, in both directions, and draws no assumed state, position or level.
 * `useDeviceCapability` is mocked per capability name; the first-push wait is
 * a switch (`waited`).
 */
import { fireEvent, render, screen } from '@testing-library/react'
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
vi.mock('../../../hooks/use-lock-door-sensor', () => ({ useLockDoorSensor: () => null }))

import { AlarmHeroCard, AlarmInlineControl } from '../alarm-hero-card'
import { CoverHeroCard } from '../cover-hero-card'
import { CoverPanel } from '../cover-panel'
import { FanHeroCard } from '../fan-hero-card'
import { HeaterHeroCard, HeaterInlineControl } from '../heater-control'
import { HumidifierHeroCard, HumidifierInlineControl } from '../humidifier-control'
import { LightHeroCard } from '../light-hero-card'
import { LockHeroCard } from '../lock-hero-card'
import { LockPanel } from '../lock-panel'
import { AutomationHeroCard, ScriptHeroCard } from '../script-automation-controls'
import { SwitchPanel } from '../switch-panel'

const trpc = {} as never
const noSlice = (cap: unknown): CapResult => ({
  cap,
  slice: undefined,
  available: false,
  online: true,
})

const setState = vi.fn()
const lock = vi.fn()
const unlock = vi.fn()
const open = vi.fn()
const close = vi.fn()
const stop = vi.fn()
const setOn = vi.fn()
const arm = vi.fn()
const disarm = vi.fn()
const run = vi.fn()
const enable = vi.fn()
const disable = vi.fn()

beforeEach(() => {
  for (const fn of [
    setState,
    lock,
    unlock,
    open,
    close,
    stop,
    setOn,
    arm,
    disarm,
    run,
    enable,
    disable,
  ]) {
    fn.mockReset()
    fn.mockResolvedValue(undefined)
  }
  // jsdom has no <dialog>.showModal()/close(); the confirm Dialog needs them.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
  }
  waited = true
  results = {
    lockControl: noSlice({ lock, unlock, open }),
    switch: noSlice({ setState }),
    fanControl: noSlice({}),
    humidifier: noSlice({ setOn }),
    cover: noSlice({ open, close, stop }),
    alarmPanel: noSlice({ arm, disarm }),
    scriptRunner: noSlice({ run, stop }),
    automationControl: noSlice({ enable, disable, trigger: vi.fn() }),
  }
})

describe('an unknown state keeps the commands (planning#1465)', () => {
  it('lock hero: two separate slides, a faded unknown glyph, never one guessed direction', () => {
    render(<LockHeroCard trpc={trpc} deviceId={1} features={undefined} />)
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.getByTestId('lock-glyph').getAttribute('data-state')).toBe('unknown')
    expect(screen.getAllByTestId('slide-thumb')).toHaveLength(2)
    expect(screen.getByText('Lock')).toBeTruthy()
    expect(screen.getByText('Unlock')).toBeTruthy()
  })

  it('lock hero draws nothing within the first-push wait and when the cap is absent', () => {
    waited = false
    const first = render(<LockHeroCard trpc={trpc} deviceId={1} features={undefined} />)
    expect(first.container.firstChild).toBeNull()
    waited = true
    results.lockControl = { cap: undefined, slice: undefined, available: false, online: true }
    const second = render(<LockHeroCard trpc={trpc} deviceId={1} features={undefined} />)
    expect(second.container.firstChild).toBeNull()
  })

  it('lock panel: Lock acts at once, Unlock waits for its confirmation in the compact layout', () => {
    render(<LockPanel trpc={trpc} deviceId={1} layout="compact" features={undefined} />)
    fireEvent.click(screen.getByTestId('lock-panel-lock'))
    expect(lock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('lock-panel-unlock'))
    expect(unlock).not.toHaveBeenCalled()
    expect(screen.getByText('Unlock device?')).toBeTruthy()
  })

  it('lock panel in the full layout sends unlock directly', () => {
    render(<LockPanel trpc={trpc} deviceId={1} layout="full" features={undefined} />)
    fireEvent.click(screen.getByTestId('lock-panel-unlock'))
    expect(unlock).toHaveBeenCalledTimes(1)
    expect(lock).not.toHaveBeenCalled()
  })

  it('fan hero: On and Off as two commands, no speed readout', () => {
    render(<FanHeroCard trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByTestId('speed-readout')).toBeNull()
    fireEvent.click(screen.getByTestId('fan-hero-on'))
    fireEvent.click(screen.getByTestId('fan-hero-off'))
    expect(setState.mock.calls.map((c) => c[0])).toEqual([{ on: true }, { on: false }])
  })

  it('light hero: On and Off as two commands, no brightness readout', () => {
    render(<LightHeroCard trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.queryByTestId('brightness-readout')).toBeNull()
    fireEvent.click(screen.getByTestId('light-hero-off'))
    fireEvent.click(screen.getByTestId('light-hero-on'))
    expect(setState.mock.calls.map((c) => c[0])).toEqual([{ on: false }, { on: true }])
  })

  it('humidifier hero and inline: On and Off, no target', () => {
    const hero = render(<HumidifierHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByTestId('humidifier-hero-on'))
    fireEvent.click(screen.getByTestId('humidifier-hero-off'))
    expect(setOn.mock.calls.map((c) => c[0])).toEqual([{ on: true }, { on: false }])
    hero.unmount()
    render(<HumidifierInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByTestId('humidifier-inline-on')).toBeTruthy()
    expect(screen.getByTestId('humidifier-inline-off')).toBeTruthy()
  })

  it('heater hero, heater inline and switch panel: On and Off, no switch drawn checked or not', () => {
    results.switch = noSlice({ setState })
    results.timedRun = noSlice(undefined)
    const hero = render(<HeaterHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByTestId('heater-hero-on'))
    expect(setState).toHaveBeenCalledWith({ on: true })
    expect(screen.queryByRole('switch')).toBeNull()
    hero.unmount()
    const inline = render(<HeaterInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByTestId('heater-inline-off')).toBeTruthy()
    inline.unmount()
    render(<SwitchPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    fireEvent.click(screen.getByTestId('switch-panel-off'))
    expect(setState).toHaveBeenLastCalledWith({ on: false })
  })

  it('cover panel keeps Open, Stop and Close with no state', () => {
    render(<CoverPanel trpc={trpc} deviceId={1} layout="compact" features={[]} />)
    fireEvent.click(screen.getByLabelText('Open'))
    fireEvent.click(screen.getByLabelText('Close'))
    expect(open).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('cover hero and panel draw no position slider for a position that was not read', () => {
    results.cover = {
      cap: { open, close, stop, setPosition: vi.fn(), setTiltPosition: vi.fn() },
      slice: { state: 'open', position: null, tiltPosition: null, lastChangedAt: 0 },
      available: true,
      online: true,
    }
    render(
      <CoverHeroCard trpc={trpc} deviceId={1} features={['cover-positionable', 'cover-tilt']} />,
    )
    expect(screen.queryByLabelText('Position')).toBeNull()
    expect(screen.queryByLabelText('Tilt position')).toBeNull()
  })

  it('alarm hero and inline: Disarm and every arm mode, none pressed', () => {
    const hero = render(<AlarmHeroCard trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByText('State unknown')).toBeTruthy()
    for (const name of ['Disarm', 'Home', 'Away', 'Night']) {
      expect(screen.getByLabelText(name).getAttribute('aria-pressed')).toBe('false')
    }
    fireEvent.click(screen.getByLabelText('Away'))
    expect(arm).toHaveBeenCalledWith({ mode: 'away' })
    fireEvent.click(screen.getByLabelText('Disarm'))
    expect(disarm).toHaveBeenCalledTimes(1)
    hero.unmount()
    render(<AlarmInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByTestId('alarm-inline-unknown')).toBeTruthy()
  })

  it('script hero: Run and Stop both offered, Stop not blocked by an assumed idle', () => {
    render(<ScriptHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByTestId('script-stop'))
    expect(stop).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('script-run'))
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('never run')).toBeNull()
  })

  it('automation hero: Enable and Disable, no "disabled" claimed', () => {
    render(<AutomationHeroCard trpc={trpc} deviceId={1} features={[]} />)
    fireEvent.click(screen.getByTestId('automation-enable'))
    fireEvent.click(screen.getByTestId('automation-disable'))
    expect(enable).toHaveBeenCalledTimes(1)
    expect(disable).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Disabled')).toBeNull()
  })

  it('every surface draws nothing while the first push is still awaited', () => {
    waited = false
    for (const el of [
      <FanHeroCard key="f" trpc={trpc} deviceId={1} features={[]} />,
      <LightHeroCard key="l" trpc={trpc} deviceId={1} features={[]} />,
      <HumidifierHeroCard key="h" trpc={trpc} deviceId={1} features={[]} />,
      <AlarmHeroCard key="a" trpc={trpc} deviceId={1} features={[]} />,
      <ScriptHeroCard key="s" trpc={trpc} deviceId={1} features={[]} />,
      <CoverPanel key="c" trpc={trpc} deviceId={1} layout="compact" features={[]} />,
    ]) {
      const view = render(el)
      expect(view.container.firstChild).toBeNull()
      view.unmount()
    }
  })
})
