// @vitest-environment jsdom
import { type ClimateAction, type ClimateControlStatus, DeviceRole } from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CLIMATE_FIXTURES } from '../__fixtures__/climate'
import { type ClimateCommands, climateModelOf } from '../connected/climate-model'
import { ClimateCard } from '../scenes/climate/ClimateCard'
import {
  type ClimateCardActions,
  type ClimateCardModel,
  climateGauge,
} from '../scenes/climate/model'

afterEach(cleanup)

const NONE: ClimateCommands = {
  targetRange: false,
  fanMode: false,
  preset: false,
  swingVertical: false,
  swingHorizontal: false,
}

function status(patch: Partial<ClimateControlStatus>): ClimateControlStatus {
  return {
    mode: 'heat',
    availableModes: ['off', 'heat', 'cool'],
    fanMode: '',
    availableFanModes: [],
    preset: '',
    availablePresets: [],
    target: 21,
    targetHigh: null,
    targetLow: null,
    targetHumidity: null,
    currentTemp: 19,
    currentHumidity: null,
    swingVertical: null,
    swingHorizontal: null,
    minTemp: 16,
    maxTemp: 30,
    tempStep: 0.5,
    lastFetchedAt: 0,
    ...patch,
  }
}

function modelOf(patch: Partial<ClimateControlStatus>): Omit<ClimateCardModel, 'common'> {
  const model = climateModelOf({
    role: DeviceRole.ClimateThermostat,
    climate: status(patch),
    valve: undefined,
    commands: NONE,
    modeLabel: (m) => m,
  })
  if (model === null) throw new Error('no climate model')
  return model
}

const first = CLIMATE_FIXTURES[0]?.model
if (first === undefined) throw new Error('no climate fixture')
const base: ClimateCardModel = first

function cardOf(
  action: ClimateAction | null,
  patch: Partial<Pick<ClimateCardModel, 'activity' | 'current' | 'target' | 'tone' | 'lit'>> = {},
): ClimateCardModel {
  return {
    ...base,
    on: action !== 'off',
    activity: 'unknown',
    action,
    current: 19,
    target: { value: 21, min: 16, max: 30, step: 0.5, label: null },
    ...patch,
  }
}

const noop = (): void => undefined
const actions: ClimateCardActions = {
  onPower: noop,
  onTarget: noop,
  onRange: noop,
  onMode: noop,
  onFan: noop,
  onSwing: noop,
  onSwingHorizontal: noop,
  onPreset: noop,
  onHeatCool: noop,
}

describe('climate activity comes from the device action, never from target vs room', () => {
  it('carries the action through to the model', () => {
    expect(modelOf({ action: 'heating' }).action).toBe('heating')
    expect(modelOf({}).action).toBeNull()
  })

  it('heating reads heat even when the room is already above the target', () => {
    expect(modelOf({ action: 'heating', currentTemp: 23 }).activity).toBe('heat')
  })

  it('idle stays idle with the room under the target: no waiting is derived from the gap', () => {
    expect(modelOf({ action: 'idle', currentTemp: 15 }).activity).toBe('idle')
  })

  it('a device that does not say its action is unknown, however far the room is from the target', () => {
    expect(modelOf({ currentTemp: 15 }).activity).toBe('unknown')
    expect(modelOf({ action: null, currentTemp: 30 }).activity).toBe('unknown')
  })

  it('cooling and off follow the action; mode off is off', () => {
    expect(modelOf({ action: 'cooling' }).activity).toBe('cool')
    expect(modelOf({ mode: 'off', action: 'off' }).activity).toBe('off')
    expect(modelOf({ mode: 'off' }).activity).toBe('off')
  })

  it('a held band follows the action too, not the room against the band', () => {
    const band = { mode: 'heat_cool' as const, target: null, targetLow: 19, targetHigh: 24 }
    expect(modelOf({ ...band, currentTemp: 15 }).activity).toBe('unknown')
    expect(modelOf({ ...band, currentTemp: 15, action: 'idle' }).activity).toBe('idle')
  })
})

describe('the card has the colour of the mode, and is solid only while the device works (planning#1639)', () => {
  const shade = (patch: Partial<ClimateControlStatus>) => {
    const { tone, lit } = modelOf(patch)
    return { tone, lit }
  }

  it('heat and cool: solid while they work or do not say, not solid while they wait', () => {
    expect(shade({ mode: 'heat', action: 'heating' })).toEqual({ tone: 'heat', lit: true })
    expect(shade({ mode: 'heat' })).toEqual({ tone: 'heat', lit: true })
    expect(shade({ mode: 'heat', action: 'idle' })).toEqual({ tone: 'heat', lit: false })
    expect(shade({ mode: 'cool', action: 'cooling' })).toEqual({ tone: 'info', lit: true })
    expect(shade({ mode: 'cool', action: 'fan' })).toEqual({ tone: 'info', lit: false })
  })

  it('dry and fan-only are blue, an automatic mode amber, off grey', () => {
    expect(shade({ mode: 'dry', action: 'drying' })).toEqual({ tone: 'info', lit: true })
    expect(shade({ mode: 'fan_only', action: 'fan' })).toEqual({ tone: 'info', lit: true })
    for (const mode of ['auto', 'heat_cool'] as const)
      for (const action of ['idle', 'heating', 'cooling', 'off', null] as const)
        expect(shade({ mode, action }), `${mode} ${action}`).toEqual({ tone: 'primary', lit: true })
    expect(shade({ mode: 'off' })).toEqual({ tone: 'muted', lit: false })
  })

  it('a device whose state is not known, or a shut valve, is grey; an open valve is heat', () => {
    const none = { role: null, climate: undefined, commands: NONE, modeLabel: (m: string) => m }
    const valve = (position: number | null) =>
      climateModelOf({ ...none, valve: { position, lastFetchedAt: 0 } })
    expect(climateModelOf({ ...none, valve: undefined, stateUnknown: true })).toMatchObject({
      tone: 'muted',
      lit: false,
    })
    expect(valve(40)).toMatchObject({ tone: 'heat', lit: true })
    expect(valve(0)).toMatchObject({ tone: 'muted', lit: false })
    expect(valve(null)).toMatchObject({ tone: 'muted', lit: false })
  })
})

describe('the stretch of the dial between room and target (planning#1639)', () => {
  const bandOf = (patch: Partial<ClimateControlStatus>) => climateGauge(modelOf(patch))?.band
  const filled = { from: 19, to: 21, waits: false }
  const outline = { from: 19, to: 21, waits: true }

  it('is filled while the device works and an outline while it waits, in heat, cool and automatic', () => {
    for (const mode of ['heat', 'cool', 'auto', 'heat_cool'] as const) {
      for (const action of ['heating', 'cooling'] as const)
        expect(bandOf({ mode, action }), `${mode} ${action}`).toEqual(filled)
      for (const action of ['idle', 'off', 'fan', 'drying'] as const)
        expect(bandOf({ mode, action }), `${mode} ${action}`).toEqual(outline)
    }
  })

  it('is filled for a device that does not say what it does, as its tile is lit', () => {
    for (const mode of ['heat', 'cool', 'auto', 'heat_cool'] as const) {
      expect(bandOf({ mode, action: null }), mode).toEqual(filled)
      expect(bandOf({ mode }), mode).toEqual(filled)
    }
  })

  it('is absent for dry, fan-only and off, without a room reading, and with the room at the target', () => {
    expect(bandOf({ mode: 'dry', action: 'drying' })).toBeNull()
    expect(bandOf({ mode: 'fan_only', action: 'fan' })).toBeNull()
    expect(bandOf({ mode: 'off' })).toBeNull()
    expect(bandOf({ action: 'heating', currentTemp: null })).toBeNull()
    expect(bandOf({ action: 'heating', currentTemp: 21 })).toBeNull()
  })

  it('goes from the room to the target when the room is above it too', () => {
    expect(bandOf({ mode: 'cool', action: 'cooling', currentTemp: 24 })).toEqual({
      from: 24,
      to: 21,
      waits: false,
    })
  })

  it('puts the hollow marker at the room temperature whatever the action', () => {
    for (const action of ['heating', 'idle', 'off', null] as const)
      expect(climateGauge(modelOf({ action }))?.marker).toBe(19)
    expect(climateGauge(modelOf({ currentTemp: null }))?.marker).toBeNull()
  })

  it('has no gauge on a band dial or without a target', () => {
    expect(climateGauge(modelOf({ target: null }))).toBeNull()
    expect(climateGauge(modelOf({ target: null, targetLow: 19, targetHigh: 24 }))).toBeNull()
  })
})

describe('ClimateCard — the dial', () => {
  it('shows the target big in the centre and "Current" under it', () => {
    render(<ClimateCard model={cardOf('heating')} actions={actions} />)
    expect(screen.getByTestId('dc-climate-centre-target').textContent).toBe('21°')
    expect(screen.getByTestId('dc-climate-current').textContent).toBe('Current 19°')
  })

  it('honours the Precision set on the device, zeros kept', () => {
    const model = cardOf('heating')
    render(
      <ClimateCard
        model={{ ...model, common: { ...model.common, precision: 1 } }}
        actions={actions}
      />,
    )
    expect(screen.getByTestId('dc-climate-centre-target').textContent).toBe('21.0°')
    expect(screen.getByTestId('dc-climate-current').textContent).toBe('Current 19.0°')
  })

  /** What the dial draws for a device that reports `patch`. */
  const drawn = (patch: Partial<ClimateControlStatus>) => {
    cleanup()
    render(<ClimateCard model={{ ...modelOf(patch), common: base.common }} actions={actions} />)
    const by = (id: string) => screen.queryByTestId(id)
    return {
      track: by('dc-dial-track')?.getAttribute('class') ?? null,
      band: by('dc-dial-band')?.getAttribute('data-band') ?? null,
      ring: by('dc-dial-ring') !== null,
      fill: by('dc-dial-fill') !== null,
      marker: by('dc-dial-marker') !== null,
      colour: by('dc-dial')?.getAttribute('class') ?? '',
      label: by('dc-state')?.innerHTML ?? '',
    }
  }

  it('the track is grey in every mode, whatever the device does (planning#1639)', () => {
    for (const mode of ['heat', 'cool', 'auto', 'heat_cool', 'dry', 'fan_only', 'off'] as const)
      for (const action of ['idle', 'heating', 'cooling', null] as const)
        expect(drawn({ mode, action }).track, `${mode} ${action}`).toContain('text-border')
  })

  it('only the stretch has the colour of the mode: filled or an outline, never a whole ring', () => {
    expect(drawn({ action: 'heating' })).toMatchObject({
      band: 'filled',
      ring: false,
      marker: true,
    })
    const waits = drawn({ action: 'idle' })
    expect(waits).toMatchObject({ band: 'outline', ring: false, fill: false, marker: true })
    expect(waits.colour).toContain('text-heat')
    expect(waits.label).toContain('text-heat')
    expect(drawn({ mode: 'auto', action: 'idle' })).toMatchObject({ band: 'outline', ring: false })
    expect(drawn({ mode: 'auto', action: null })).toMatchObject({ band: 'filled', ring: false })
  })

  it('dry and fan-only have a thin ring in place of the stretch, with or without a target', () => {
    for (const mode of ['dry', 'fan_only'] as const) {
      const dial = drawn({ mode })
      expect(dial, mode).toMatchObject({ band: null, ring: true, fill: false })
      expect(dial.colour).toContain('text-info')
      expect(drawn({ mode, target: null }), mode).toMatchObject({ ring: true, colour: '' })
    }
  })

  it('without a room or a target, or with the two equal, the arc is grey and the label keeps the colour', () => {
    for (const patch of [{ currentTemp: null }, { target: null }, { currentTemp: 21 }]) {
      const dial = drawn({ action: 'heating', ...patch })
      expect(dial, JSON.stringify(patch)).toMatchObject({ band: null, ring: false, fill: false })
      expect(dial.track).toContain('text-border')
      expect(dial.label).toContain('text-heat')
    }
  })

  it('off is grey, with nothing drawn on the track', () => {
    const off = drawn({ mode: 'off' })
    expect(off).toMatchObject({ band: null, ring: false, fill: false })
    expect(off.colour).toContain('text-border')
    expect(screen.getByTestId('dc-state').firstElementChild?.className).toContain(
      'text-foreground-muted',
    )
  })

  it('a held band is hollow while the device waits, in an automatic mode too', () => {
    const held = { mode: 'heat_cool' as const, target: null, targetLow: 19, targetHigh: 24 }
    const hollow = (patch: Partial<ClimateControlStatus>): boolean => {
      drawn({ ...held, ...patch })
      return screen.queryByTestId('dc-range-dial-core') !== null
    }
    expect(hollow({ action: 'idle' })).toBe(true)
    expect(hollow({ mode: 'heat', action: 'idle' })).toBe(true)
    expect(hollow({ action: 'heating' })).toBe(false)
    expect(hollow({ action: null })).toBe(false)
    expect(hollow({ mode: 'off' })).toBe(false)
  })

  it('what moves behind the dial has the colour of the mode, not of the activity', () => {
    const model = {
      ...cardOf('heating', { activity: 'heat' }),
      tone: 'primary' as const,
      lit: true,
    }
    const { container } = render(<ClimateCard model={model} actions={actions} />)
    expect(container.querySelector('.dc-fx')?.className).toContain('text-primary-text')
  })

  it('names the activity from the action, and says nothing when the device does not say', () => {
    render(<ClimateCard model={cardOf('heating', { activity: 'heat' })} actions={actions} />)
    expect(screen.getByTestId('dc-state').textContent).toContain('Heating')
    cleanup()
    render(<ClimateCard model={cardOf(null)} actions={actions} />)
    const text = screen.getByTestId('dc-state').textContent ?? ''
    expect(text).not.toMatch(/Heating|Cooling|Idle|On|Off/)
  })
})
