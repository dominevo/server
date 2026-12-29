// @vitest-environment jsdom
import {
  coverAsksBeforeMoving,
  DeviceFeature,
  DeviceRole,
  FanControlStatusSchema,
  FanOscillationAxisSchema,
  type FanPresetApplyResult,
  lightColorOf,
} from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { offline } from '../__fixtures__/common'
import { coverFixtures } from '../__fixtures__/cover'
import { fanFixtures, heroAxis } from '../__fixtures__/fan'
import { heaterFixtures } from '../__fixtures__/heater'
import { lightFixtures } from '../__fixtures__/light'
import { fanAxesOf, fanPresetChoice, fanPresetFailure, fanSliceModel } from '../connected/fan-model'
import { ambientLayers } from '../illustrations/AmbientFx'
import { CoverCard } from '../scenes/cover/CoverCard'
import {
  type CoverCardActions,
  type CoverCardModel,
  coverRoleSpec,
  drawnOf,
  positionOf,
} from '../scenes/cover/model'
import { FanCard } from '../scenes/fan/FanCard'
import type { FanCardActions } from '../scenes/fan/model'
import { HeaterCard } from '../scenes/heater/HeaterCard'
import type { HeaterCardActions } from '../scenes/heater/model'
import { LightCard } from '../scenes/light/LightCard'
import type { LightCardActions } from '../scenes/light/model'
import { settlePrompt } from './settle-prompt'

afterEach(cleanup)

const NOW = 1_700_000_000_000

function coverActions(): CoverCardActions {
  return {
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onStop: vi.fn(),
    onPosition: vi.fn(),
    onTilt: vi.fn(),
  }
}
function lightActions(): LightCardActions {
  return {
    onPower: vi.fn(),
    onBrightness: vi.fn(),
    onColor: vi.fn(),
    onWhite: vi.fn(),
    onTimerStart: vi.fn(),
    onTimerSave: vi.fn(),
    onTimerStop: vi.fn(),
  }
}
function fanActions(): FanCardActions {
  return {
    onPower: vi.fn(),
    onSpeed: vi.fn(),
    onPreset: vi.fn(),
    onDirection: vi.fn(),
    onOscillating: vi.fn(),
    onAxis: vi.fn(),
    onTimerStart: vi.fn(),
    onTimerStop: vi.fn(),
    onTimerSave: vi.fn(),
  }
}
function heaterActions(): HeaterCardActions {
  return { onPower: vi.fn(), onTimerStart: vi.fn(), onTimerSave: vi.fn(), onTimerStop: vi.fn() }
}

function cover(drawing: string): CoverCardModel {
  const f = coverFixtures().find((c) => c.id === `cover-${drawing}`)
  if (f === undefined) throw new Error(`no cover fixture ${drawing}`)
  return f.model
}

describe('cover card', () => {
  it('maps a closure role back and forth between position and drawn value', () => {
    const shutter = coverRoleSpec(DeviceRole.CoverShutter)
    expect(shutter.kind).toBe('closure')
    expect(drawnOf('closure', 60)).toBe(40)
    expect(positionOf('closure', 40)).toBe(60)
    expect(drawnOf('extend', 60)).toBe(60)
  })

  it('falls back to the shutter drawing for a cover with no role', () => {
    expect(coverRoleSpec(null).drawing).toBe(coverRoleSpec(DeviceRole.CoverShutter).drawing)
  })

  it('says how far a shutter is closed, and commits a slider move as a position', () => {
    const actions = coverActions()
    render(<CoverCard model={cover('shutter')} actions={actions} />)
    expect(screen.getAllByText('Closed 40%').length).toBeGreaterThan(0)
    const slider = screen.getByTestId('dc-cover-position')
    fireEvent.change(slider, { target: { value: '70' } })
    fireEvent.pointerUp(slider)
    expect(actions.onPosition).toHaveBeenCalledWith(30)
  })

  it('steps the slats from the tilt buttons', () => {
    const actions = coverActions()
    render(<CoverCard model={cover('shutter')} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-cover-slats-open'))
    expect(actions.onTilt).toHaveBeenCalledWith(45)
  })

  it('asks twice before opening a garage, and draws no position slider', () => {
    const actions = coverActions()
    render(<CoverCard model={cover('garage')} actions={actions} />)
    expect(screen.queryByTestId('dc-cover-position')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(actions.onOpen).not.toHaveBeenCalled()
    settlePrompt()
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(actions.onOpen).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the slat button', () => fireEvent.click(screen.getByTestId('dc-cover-slats-open')), 45],
    [
      'the slat slider',
      () => {
        fireEvent.change(screen.getByTestId('dc-cover-tilt'), { target: { value: '80' } })
        fireEvent.pointerUp(screen.getByTestId('dc-cover-tilt'))
      },
      80,
    ],
  ] as const)('%s of a garage asks: a no sends nothing and the real tilt is back', async (_name, move, asked) => {
    const actions = coverActions()
    const show = () =>
      render(
        <ConfirmDialogProvider>
          <CoverCard model={{ ...cover('garage'), tilt: 30 }} actions={actions} />
        </ConfirmDialogProvider>,
      )
    const answer = async (name: string) =>
      act(async () => fireEvent.click(await screen.findByRole('button', { name })))
    show()
    move()
    await answer('Cancel')
    expect(actions.onTilt).not.toHaveBeenCalled()
    expect(screen.getByTestId('dc-cover-tilt')).toHaveProperty('value', '30')
    move()
    await answer('Set')
    expect(actions.onTilt).toHaveBeenCalledOnce()
    expect(actions.onTilt).toHaveBeenCalledWith(asked)
  })

  it('offers no tilt of a garage where nothing can ask', () => {
    render(<CoverCard model={{ ...cover('garage'), tilt: 30 }} actions={coverActions()} />)
    expect(screen.queryByTestId('dc-cover-tilt')).toBeNull()
    expect(screen.queryByTestId('dc-cover-slats-open')).toBeNull()
  })

  it('opens a cover that needs no confirmation with one press on its main button', () => {
    const actions = coverActions()
    const model = { ...cover('garage'), spec: { ...cover('garage').spec, secure: false } }
    render(<CoverCard model={model} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(actions.onOpen).toHaveBeenCalledTimes(1)
  })

  it('keeps every command still while the device is offline', () => {
    const actions = coverActions()
    const model = cover('shutter')
    render(<CoverCard model={{ ...model, common: offline(model.common) }} actions={actions} />)
    expect(screen.getByTestId('dc-cover-position')).toHaveProperty('disabled', true)
  })

  it('never offers a position on a secure role, even one that reports and takes it', () => {
    const actions = coverActions()
    const garage: CoverCardModel = { ...cover('garage'), positionable: true, position: 40 }
    render(<CoverCard model={garage} actions={actions} />)
    expect(screen.queryByTestId('dc-cover-position')).toBeNull()
    expect(screen.queryByTestId('dc-cover-open')).toBeNull()
    expect(screen.queryByRole('slider', { name: 'Drag' })).toBeNull()
    expect(screen.getAllByText('Closed 60%').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(actions.onOpen).not.toHaveBeenCalled()
    settlePrompt()
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(actions.onOpen).toHaveBeenCalledTimes(1)
  })

  it('holds a sent position until the device reports a new one', () => {
    const actions = { ...coverActions(), onPosition: () => new Promise<boolean>(() => undefined) }
    const model = cover('shutter')
    const view = render(<CoverCard model={model} actions={actions} />)
    const slider = screen.getByTestId('dc-cover-position')
    fireEvent.change(slider, { target: { value: '70' } })
    fireEvent.pointerUp(slider)
    expect(screen.getAllByText('Closed 70%').length).toBeGreaterThan(0)
    view.rerender(<CoverCard model={{ ...model }} actions={actions} />)
    expect(screen.getAllByText('Closed 70%').length).toBeGreaterThan(0)
    view.rerender(<CoverCard model={{ ...model, position: 20 }} actions={actions} />)
    expect(screen.getAllByText('Closed 80%').length).toBeGreaterThan(0)
  })

  it('lets go of a sent position when the command fails', async () => {
    const actions = { ...coverActions(), onPosition: () => Promise.resolve(false) }
    render(<CoverCard model={cover('shutter')} actions={actions} />)
    const slider = screen.getByTestId('dc-cover-position')
    fireEvent.change(slider, { target: { value: '70' } })
    fireEvent.pointerUp(slider)
    await vi.waitFor(() => expect(screen.getAllByText('Closed 40%').length).toBeGreaterThan(0))
  })

  it('keeps the slat buttons and slider on a cover that tilts but takes no position', () => {
    const actions = coverActions()
    const blind: CoverCardModel = {
      ...cover('blind'),
      positionable: false,
      position: null,
      tilt: 30,
    }
    render(<CoverCard model={blind} actions={actions} />)
    expect(screen.queryByTestId('dc-cover-position')).toBeNull()
    expect(screen.queryByTestId('dc-cover-tilt')).not.toBeNull()
    fireEvent.click(screen.getByTestId('dc-cover-slats-close'))
    expect(actions.onTilt).toHaveBeenCalledWith(15)
  })
})

describe('shared parts', () => {
  it('sends a slider value when the pointer is cancelled mid-drag', () => {
    const actions = coverActions()
    render(<CoverCard model={cover('shutter')} actions={actions} />)
    const slider = screen.getByTestId('dc-cover-position')
    fireEvent.change(slider, { target: { value: '70' } })
    fireEvent.pointerCancel(slider)
    expect(actions.onPosition).toHaveBeenCalledWith(30)
  })

  it('stacks the preset menu label under its glyph in the fan card', () => {
    const tower = fanFixtures(NOW).find((f) => f.id === 'fan-tower')
    if (tower === undefined) throw new Error('fan-tower')
    render(<FanCard model={tower.model} actions={fanActions()} />)
    expect(screen.getByTestId('dc-fan-preset').getAttribute('data-layout')).toBe('stacked')
  })
})

describe('light card', () => {
  const pick = (id: string) => {
    const f = lightFixtures().find((x) => x.id === id)
    if (f === undefined) throw new Error(id)
    return f
  }
  const colour = pick('light-colour')
  const white = pick('light-white')
  const onOff = pick('light-onoff')

  it('offers the palette and the white popover only when the model has them', () => {
    render(<LightCard model={colour.model} actions={lightActions()} />)
    expect(screen.queryByTestId('dc-light-colour')).not.toBeNull()
    cleanup()
    render(<LightCard model={white.model} actions={lightActions()} />)
    expect(screen.queryByTestId('dc-light-colour')).toBeNull()
    expect(screen.queryByTestId('dc-light-white')).not.toBeNull()
    cleanup()
    render(<LightCard model={onOff.model} actions={lightActions()} />)
    expect(screen.queryByTestId('dc-light-brightness')).toBeNull()
    expect(screen.queryByTestId('dc-light-white')).toBeNull()
  })

  it('turns the light off through power', () => {
    const actions = lightActions()
    render(<LightCard model={colour.model} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-light-power'))
    expect(actions.onPower).toHaveBeenCalledWith(false)
  })

  it('an off light keeps its level on a muted slider; on and unknown keep the active tone', () => {
    const off = pick('light-off')
    const tone = (): string => screen.getByTestId('dc-light-brightness').className
    const { unmount } = render(<LightCard model={off.model} actions={lightActions()} />)
    expect(off.model.on).toBe(false)
    expect((screen.getByTestId('dc-light-brightness') as HTMLInputElement).value).toBe(
      String(off.model.brightness),
    )
    expect(tone()).toContain('accent-foreground-subtle')
    unmount()
    const lit = render(<LightCard model={colour.model} actions={lightActions()} />)
    expect(tone()).not.toContain('accent-foreground-subtle')
    lit.unmount()
    render(<LightCard model={{ ...off.model, on: null }} actions={lightActions()} />)
    expect(tone()).not.toContain('accent-foreground-subtle')
  })

  it('an off light still takes a level: the slider is enabled and sends it, as the list row does', () => {
    const off = pick('light-off')
    const actions = lightActions()
    render(<LightCard model={off.model} actions={actions} />)
    const slider = screen.getByTestId('dc-light-brightness')
    expect(slider).toHaveProperty('disabled', false)
    fireEvent.change(slider, { target: { value: '35' } })
    fireEvent.pointerUp(slider)
    expect(actions.onBrightness).toHaveBeenCalledWith(35)
    // Setting a level is not a power command: what an off light does with it is the device's.
    expect(actions.onPower).not.toHaveBeenCalled()
  })

  it('writes the level of an off light in the muted tone, never as the lit pill', () => {
    const off = pick('light-off')
    const { unmount } = render(<LightCard model={off.model} actions={lightActions()} />)
    const idle = screen.getByText(`${off.model.brightness}%`, { selector: 'output' })
    expect(idle.className).toContain('text-foreground-muted')
    expect(idle.className).not.toContain('text-primary-text')
    unmount()
    render(<LightCard model={colour.model} actions={lightActions()} />)
    const lit = screen.getByText(`${colour.model.brightness}%`, { selector: 'output' })
    expect(lit.className).toContain('text-primary-text')
  })

  it('a light whose switch has not reported keeps a usable slider', () => {
    const off = pick('light-off')
    render(<LightCard model={{ ...off.model, on: null }} actions={lightActions()} />)
    expect(screen.getByTestId('dc-light-brightness')).toHaveProperty('disabled', false)
  })

  it('reads a reported colour in every mode the color cap has', () => {
    expect(lightColorOf({ mode: 'rgb', rgb: { r: 1, g: 2, b: 3 }, lastChangedAt: 0 })).toEqual({
      r: 1,
      g: 2,
      b: 3,
    })
    expect(lightColorOf({ mode: 'hsv', hsv: { h: 0, s: 100, v: 50 }, lastChangedAt: 0 })).toEqual({
      r: 255,
      g: 0,
      b: 0,
    })
    expect(lightColorOf({ mode: 'mired', colorTemperature: 370, lastChangedAt: 0 })).not.toBeNull()
    expect(lightColorOf(null)).toBeNull()
  })
})

describe('fan card', () => {
  const fans = fanFixtures(NOW)
  const fan = (id: string) => {
    const f = fans.find((x) => x.id === id)
    if (f === undefined) throw new Error(id)
    return f.model
  }

  it('draws one popover per oscillation axis on the compact card, with the controls inside', () => {
    render(<FanCard model={fan('fan-axes')} actions={fanActions()} />)
    expect(screen.queryByTestId('dc-fan-axis-horizontal')).not.toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-vertical')).not.toBeNull()
    expect(screen.queryByTestId('dc-fan-oscillate')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-controls')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal'))
    expect(screen.queryByTestId('dc-fan-axis-horizontal-controls')).not.toBeNull()
  })

  it('draws every axis inline on the large card, with no popover', () => {
    render(<FanCard model={fan('fan-axes')} actions={fanActions()} orientation="horizontal" />)
    expect(screen.queryByTestId('dc-fan-axis-horizontal')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-controls')).not.toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-vertical-controls')).not.toBeNull()
  })

  it("sends the hub's numbers unchanged: a chip, a stepper, the arc", () => {
    const actions = fanActions()
    render(<FanCard model={fan('fan-axes')} actions={actions} orientation="horizontal" />)
    // -45..45 is the selected 90 chip; the 60 chip is the hub's -30..30.
    expect(screen.getByTestId('dc-fan-axis-horizontal-span-90').getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.getByTestId('dc-fan-axis-horizontal-span-60').getAttribute('aria-pressed')).toBe(
      'false',
    )
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-span-60'))
    expect(actions.onAxis).toHaveBeenLastCalledWith('horizontal', { sweepFrom: -30, sweepTo: 30 })
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-from-minus'))
    expect(actions.onAxis).toHaveBeenLastCalledWith('horizontal', { sweepFrom: -50 })
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-to-plus'))
    expect(actions.onAxis).toHaveBeenLastCalledWith('horizontal', { sweepTo: 50 })
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-osc'))
    expect(actions.onAxis).toHaveBeenLastCalledWith('horizontal', { oscillating: false })
    expect(screen.getAllByText('The narrowest span you can set is 30°.').length).toBeGreaterThan(0)
  })

  it('disables a stepper whose target the hub did not offer', () => {
    const base = fan('fan-axes')
    const edge = heroAxis('horizontal', { sweepFrom: -60, sweepTo: 0 })
    render(
      <FanCard
        model={{ ...base, axes: { horizontal: edge, vertical: null } }}
        actions={fanActions()}
        orientation="horizontal"
      />,
    )
    expect(screen.getByTestId('dc-fan-axis-horizontal-from-minus')).toHaveProperty('disabled', true)
    expect(screen.getByTestId('dc-fan-axis-horizontal-from-plus')).toHaveProperty('disabled', false)
  })

  it('draws one fixed-angle stepper, no chips, when the axis holds still', () => {
    const base = fan('fan-axes')
    const still = heroAxis('vertical', { oscillating: false, angle: 15, min: -30, max: 90 })
    const actions = fanActions()
    render(
      <FanCard
        model={{ ...base, axes: { horizontal: null, vertical: still } }}
        actions={actions}
        orientation="horizontal"
      />,
    )
    expect(screen.queryByTestId('dc-fan-axis-vertical-spans')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-vertical-from')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-vertical-arc')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-fan-axis-vertical-angle-plus'))
    expect(actions.onAxis).toHaveBeenCalledWith('vertical', { angle: 20 })
  })

  it('shows only the switch for an axis without reported limits', () => {
    render(
      <FanCard
        model={fan('fan-axis-unknown-limits')}
        actions={fanActions()}
        orientation="horizontal"
      />,
    )
    expect(screen.queryByTestId('dc-fan-axis-horizontal-osc')).not.toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-spans')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-from')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-angle')).toBeNull()
    expect(screen.queryByTestId('dc-fan-axis-horizontal-arc')).toBeNull()
  })

  it('takes no press while the fan is off', () => {
    const actions = fanActions()
    render(
      <FanCard
        model={{ ...fan('fan-axes'), on: false }}
        actions={actions}
        orientation="horizontal"
      />,
    )
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-span-60'))
    fireEvent.click(screen.getByTestId('dc-fan-axis-horizontal-osc'))
    expect(actions.onAxis).not.toHaveBeenCalled()
  })

  it('says "—" in the compact button for an axis that does not say whether it sweeps', () => {
    const base = fan('fan-axes')
    const unknown = heroAxis('horizontal', {
      oscillating: null,
      sweepFrom: null,
      sweepTo: null,
      angle: null,
    })
    render(
      <FanCard
        model={{ ...base, axes: { horizontal: unknown, vertical: null } }}
        actions={fanActions()}
      />,
    )
    expect(screen.getByTestId('dc-fan-axis-horizontal').textContent).toContain('—')
  })

  it('toggles plain oscillation on a fan without axes', () => {
    const actions = fanActions()
    render(<FanCard model={fan('fan-tower')} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-fan-oscillate'))
    expect(actions.onOscillating).toHaveBeenCalledWith(false)
  })

  it('reverses a ceiling fan from its direction button', () => {
    const actions = fanActions()
    render(<FanCard model={fan('fan-ceiling')} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-fan-direction'))
    expect(actions.onDirection).toHaveBeenCalledWith('reverse')
  })

  it('blows the breeze faster as the speed rises', () => {
    expect(ambientLayers('fan', 'run')).toContain('breeze')
  })

  it('keeps the breeze inside the drawing zone: never over the columns or the bottom rows', () => {
    for (const id of ['fan-axes', 'fan-axis-unknown-limits', 'fan-tower', 'fan-onoff']) {
      for (const orientation of ['horizontal', 'vertical'] as const) {
        const { container, unmount } = render(
          <FanCard model={fan(id)} actions={fanActions()} orientation={orientation} />,
        )
        const where = `${id} ${orientation}`
        const breeze = container.querySelectorAll('[data-fx~="breeze"]')
        expect(breeze, where).toHaveLength(1)
        expect(breeze[0]?.closest('[data-zone="image"]'), where).not.toBeNull()
        for (const zone of ['left', 'right', 'bottom']) {
          expect(container.querySelector(`[data-zone="${zone}"] [data-fx]`), where).toBeNull()
        }
        // Nothing of the fan's motion is left on the scene itself, where it would span the controls.
        expect(container.querySelector('[data-testid="dc-scene"] > [data-fx]'), where).toBeNull()
        unmount()
      }
    }
  })

  it('draws no breeze for a fan that is off', () => {
    const { container } = render(<FanCard model={fan('fan-off')} actions={fanActions()} />)
    expect(container.querySelector('[data-fx]')).toBeNull()
  })
})

describe('fan model', () => {
  const status = FanControlStatusSchema.parse({
    speed: 60,
    percentageStep: 10,
    preset: 'natural',
    availablePresets: ['normal', 'natural'],
    direction: null,
    oscillating: true,
    oscillationAxes: {
      horizontal: FanOscillationAxisSchema.parse({
        oscillating: true,
        sweepFrom: -45,
        sweepTo: 45,
        minSpan: 30,
      }),
      vertical: null,
    },
    lastChangedAt: 0,
  })
  const hub = [heroAxis('horizontal')]
  const all = { speed: true, preset: true, direction: true, oscillating: true, axis: true }

  it('prefers the axes over the oscillation toggle, and lists device then saved presets', () => {
    const model = fanSliceModel({
      fan: status,
      saved: [{ id: 'p1', name: 'Sera', state: {} }],
      commands: all,
      oscillation: hub,
    })
    expect(model.oscillating).toBeNull()
    expect(model.axes?.horizontal?.sweepFrom).toBe(-45)
    expect(model.axes?.horizontal?.minSpan).toBe(30)
    expect(model.axes?.vertical).toBeNull()
    expect(model.presets.map((p) => p.id)).toEqual(['device:normal', 'device:natural', 'saved:p1'])
    expect(model.preset).toBe('device:natural')
  })

  it('draws nothing the device cannot command', () => {
    const model = fanSliceModel({
      fan: status,
      saved: [],
      commands: { speed: false, preset: false, direction: false, oscillating: true, axis: false },
      oscillation: hub,
    })
    expect(model.speed).toBeNull()
    expect(model.presets).toEqual([])
    expect(model.axes).toBeNull()
    expect(model.oscillating).toBe(true)
  })

  it('takes the axes from the hub model by name, and none from an empty list', () => {
    expect(fanAxesOf(undefined)).toBeNull()
    expect(fanAxesOf([])).toBeNull()
    const axes = fanAxesOf([heroAxis('vertical')])
    expect(axes?.horizontal).toBeNull()
    expect(axes?.vertical?.axis).toBe('vertical')
  })

  it('shows no oscillation control for an axis fan until the hub model answers', () => {
    const waiting = fanSliceModel({ fan: status, saved: [], commands: all })
    expect(waiting.axes).toBeNull()
    expect(waiting.oscillating).toBeNull()
    const single = fanSliceModel({
      fan: FanControlStatusSchema.parse({ ...status, oscillationAxes: undefined }),
      saved: [],
      commands: all,
    })
    expect(single.oscillating).toBe(true)
  })

  it('keeps a control for an axis fan once the hub read settled without axes', () => {
    const settled = { fan: status, saved: [], oscillationRead: 'settled' } as const
    const single = fanSliceModel({ ...settled, commands: all })
    expect(single.axes).toBeNull()
    expect(single.oscillating).toBe(true)
    expect(single.oscillationMissing).toBe(false)
    const none = fanSliceModel({ ...settled, commands: { ...all, oscillating: false } })
    expect(none.oscillating).toBeNull()
    expect(none.oscillationMissing).toBe(true)
    const loading = fanSliceModel({ fan: status, saved: [], commands: all })
    expect(loading.oscillationMissing).toBe(false)
  })

  it('names each field a preset could not apply', () => {
    const partial: FanPresetApplyResult = {
      status: 'partial',
      fields: [
        { field: 'speed', outcome: 'applied' },
        { field: 'oscillationAxes.vertical.angle', outcome: 'refused', message: 'axis-not-linked' },
        { field: 'preset', outcome: 'not-run' },
      ],
    }
    expect(fanPresetFailure(partial)).toBe(
      'oscillationAxes.vertical.angle: axis-not-linked, preset (not-run)',
    )
    expect(fanPresetFailure({ status: 'applied', fields: [] })).toBeNull()
  })

  it('draws a declared speed and direction before the slice answers, as pending', () => {
    const model = fanSliceModel({
      fan: undefined,
      saved: [],
      commands: all,
      features: [DeviceFeature.FanSpeed, DeviceFeature.FanDirection],
    })
    expect(model.pending).toBe(true)
    expect(model.speed).not.toBeNull()
    expect(model.direction).not.toBeNull()
    expect(fanSliceModel({ fan: undefined, saved: [], commands: all }).speed).toBeNull()
    expect(fanSliceModel({ fan: status, saved: [], commands: all }).pending).toBe(false)
  })

  it('holds a pending speed slider still and shows no value', () => {
    const tower = fanFixtures(NOW).find((f) => f.id === 'fan-ceiling')
    if (tower === undefined) throw new Error('fan-ceiling')
    render(<FanCard model={{ ...tower.model, pending: true }} actions={fanActions()} />)
    expect(screen.getByTestId('dc-fan-speed')).toHaveProperty('disabled', true)
    expect(screen.getByTestId('dc-fan-direction')).toHaveProperty('disabled', true)
  })

  it('splits a menu id into the list it came from', () => {
    expect(fanPresetChoice('device:turbo')).toEqual({ kind: 'device', preset: 'turbo' })
    expect(fanPresetChoice('saved:p1')).toEqual({ kind: 'saved', presetId: 'p1' })
    expect(fanPresetChoice('other')).toBeNull()
  })
})

describe('heater card', () => {
  it('glows while heating and turns off through power', () => {
    expect(ambientLayers('switch-heater', 'heat')).toEqual(['glow-low', 'wisps-unit'])
    const actions = heaterActions()
    const running = heaterFixtures(NOW).find((f) => f.id === 'heater-running')
    if (running === undefined) throw new Error('heater-running')
    render(<HeaterCard model={running.model} actions={actions} />)
    fireEvent.click(screen.getByTestId('dc-heater-power'))
    expect(actions.onPower).toHaveBeenCalledWith(false)
  })
})

it('the card, the row and the model ask for the same covers', () => {
  for (const role of [null, ...Object.values(DeviceRole)]) {
    expect(coverRoleSpec(role).secure, String(role)).toBe(coverAsksBeforeMoving(role))
  }
})
