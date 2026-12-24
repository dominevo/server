// @vitest-environment jsdom
/**
 * The Wave-C scenes and their pure models: what a heat pump and a water heater
 * draw from a status, which card a device type resolves to, and every mockup
 * fixture rendering through the shell.
 */
import {
  DeviceType,
  type HeatPumpCircuit,
  type HeatPumpStatus,
  type WaterHeaterStatus,
  heatPumpActivityOf,
  waterHeaterActivityOf,
} from '@dominevo/types'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultUiText } from '../../../contexts/ui-text'
import { energyFixtures } from '../__fixtures__/energy'
import { heatPumpFixtures } from '../__fixtures__/heat-pump'
import { waterHeaterFixtures } from '../__fixtures__/water-heater'
import { connectedCardKindOf } from '../connected/ConnectedDeviceCard'
import {
  heatPumpCircuitPicker,
  heatPumpCircuitView,
  heatPumpSystemModes,
} from '../connected/heat-pump-model'
import { waterHeaterOnMode } from '../connected/water-heater-model'
import { EnergyCard, energyNodes, energySince } from '../scenes/energy/EnergyCard'
import type { EnergyFlows } from '../scenes/energy/model'
import { HeatPumpCard } from '../scenes/heat-pump/HeatPumpCard'
import type { HeatPumpCardActions } from '../scenes/heat-pump/model'
import { WaterHeaterCard, waterHeaterFill } from '../scenes/water-heater/WaterHeaterCard'
import type { WaterHeaterCardActions } from '../scenes/water-heater/model'

afterEach(cleanup)

const t = defaultUiText

const CIRCUIT: HeatPumpCircuit = {
  id: 'hc1',
  kind: 'heating',
  label: 'Circuit 1',
  icon: 'flame',
  currentTemp: 21,
  targetTemp: 22,
  mode: 'auto',
  active: false,
  operationMode: { value: 'auto', allowed: ['auto', 'manual'] },
  heatCoolMode: null,
  summerWinter: null,
  comfortSetpoint: null,
  ecoSetpoint: null,
  maxFlowTemp: null,
  temperatureLevel: null,
  chargeDuration: null,
  extraHotWater: null,
  levelTemperatures: null,
  controlType: null,
  tankBottomTemp: null,
  maxCylinderTemp: null,
  yieldKwh: null,
  deviceId: null,
}
const DHW: HeatPumpCircuit = {
  ...CIRCUIT,
  id: 'dhw1',
  kind: 'dhw',
  currentTemp: 48,
  targetTemp: 55,
  operationMode: null,
  temperatureLevel: { value: 'eco', allowed: ['low', 'high', 'eco'] },
}
const PUMP: HeatPumpStatus = {
  circuits: [CIRCUIT, DHW],
  system: { silent: null, away: null, additionalHeater: null, holiday: null },
  power: { thermalW: null, electricalW: null, compressorPct: null },
  temperatures: { supply: null, return: null, outdoor: null },
  energy: { thermalKwh: null, electricalKwh: null },
  waterPressureBar: null,
  starts: null,
  workingTime: null,
  heatDemand: null,
  heatSourceType: null,
  compressorRunning: null,
  hourAverage: null,
  lastFetchedAt: 0,
}
const WATER: WaterHeaterStatus = {
  currentTemp: 50,
  targetTemp: 55,
  operationMode: 'eco',
  availableModes: ['off', 'eco', 'boost'],
  away: false,
  minTemp: 30,
  maxTemp: 60,
  lastChangedAt: 0,
}

describe('heat pump model', () => {
  it('is idle when the compressor is still, whatever circuit claims to be active', () => {
    const active = { ...PUMP, circuits: [{ ...DHW, active: true }] }
    expect(heatPumpActivityOf({ ...active, power: { ...PUMP.power, compressorPct: 0 } })).toBe(
      'idle',
    )
    expect(heatPumpActivityOf({ ...active, power: { ...PUMP.power, compressorPct: 40 } })).toBe(
      'dhw',
    )
    expect(heatPumpActivityOf(PUMP)).toBe('idle')
  })

  it('reads running from the electrical draw when no compressor is reported', () => {
    const cooling = { ...CIRCUIT, kind: 'cooling' as const, active: true }
    expect(
      heatPumpActivityOf({
        ...PUMP,
        circuits: [cooling],
        power: { ...PUMP.power, electricalW: 900 },
      }),
    ).toBe('cool')
  })

  it('trusts the compressor status the gateway reports over the modulation', () => {
    const active = { ...PUMP, circuits: [{ ...DHW, active: true }] }
    const modulating = { ...active, power: { ...PUMP.power, compressorPct: 40 } }
    expect(heatPumpActivityOf({ ...modulating, compressorRunning: false })).toBe('idle')
    expect(heatPumpActivityOf({ ...modulating, compressorRunning: true })).toBe('dhw')
    expect(heatPumpActivityOf({ ...active, compressorRunning: true })).toBe('dhw')
  })

  it('offers only declared, choosable system modes, in a fixed order', () => {
    const modes = heatPumpSystemModes(
      {
        holiday: { value: 'off', allowed: ['off', 'hm2', 'hm3'] },
        silent: { value: 'off', allowed: ['off', 'on'] },
        away: { value: null, allowed: [] },
        additionalHeater: { value: 'auto', allowed: ['auto', 'manual', 'off'] },
      },
      t,
    )
    expect(modes.map((m) => m.id)).toEqual(['silent', 'additionalHeater', 'holiday'])
    expect(modes.find((m) => m.id === 'silent')?.toggleOn).toBe('on')
    expect(modes.find((m) => m.id === 'additionalHeater')?.toggleOn).toBeNull()
    expect(modes.find((m) => m.id === 'holiday')?.toggleOn).toBe('hm2')
  })

  it('picks a level for hot water and a mode for a heating circuit', () => {
    expect(heatPumpCircuitPicker(DHW, t)?.kind).toBe('level')
    expect(heatPumpCircuitPicker(CIRCUIT, t)?.kind).toBe('mode')
    expect(heatPumpCircuitPicker({ ...CIRCUIT, operationMode: null }, t)).toBeNull()
    expect(heatPumpCircuitView({ ...DHW, active: true }, t).detail).toContain('55')
  })
})

describe('water heater model', () => {
  it('derives off, away, heating and ready', () => {
    expect(waterHeaterActivityOf({ ...WATER, operationMode: 'off' })).toBe('off')
    expect(waterHeaterActivityOf({ ...WATER, away: true })).toBe('away')
    expect(waterHeaterActivityOf(WATER)).toBe('heat')
    expect(waterHeaterActivityOf({ ...WATER, currentTemp: 56 })).toBe('idle')
  })

  it('turns back on in the last mode it ran, else the first one that is not off', () => {
    expect(waterHeaterOnMode({ ...WATER, lastActiveMode: 'boost' })).toBe('boost')
    expect(waterHeaterOnMode(WATER)).toBe('eco')
    expect(waterHeaterOnMode({ ...WATER, availableModes: ['eco', 'boost'] })).toBeNull()
  })

  it('fills the tank to the temperature, never empty', () => {
    expect(waterHeaterFill(null, 60)).toBeCloseTo(0.08)
    expect(waterHeaterFill(60, 60)).toBe(1)
    expect(waterHeaterFill(35, 60)).toBeCloseTo(0.5)
  })
})

describe('dispatch', () => {
  it('draws a heat pump only with its status, and a water heater only with its cap', () => {
    expect(connectedCardKindOf(DeviceType.HeatPump, null, ['heat-pump-status'])).toBe('heat-pump')
    expect(connectedCardKindOf(DeviceType.HeatPump, null, ['switch'])).toBeNull()
    expect(connectedCardKindOf(DeviceType.WaterHeater, null, ['water-heater'])).toBe('water-heater')
    expect(connectedCardKindOf(DeviceType.WaterHeater, null, ['switch'])).toBeNull()
  })
})

describe('fixtures', () => {
  const hpActions = (): HeatPumpCardActions => ({ onCircuit: vi.fn(), onSystemMode: vi.fn() })
  const whActions = (): WaterHeaterCardActions => ({
    onPower: vi.fn(),
    onTarget: vi.fn(),
    onMode: vi.fn(),
    onAway: vi.fn(),
  })

  it.each(heatPumpFixtures().map((f) => [f.id, f] as const))('heat pump %s renders', (_, f) => {
    render(<HeatPumpCard model={f.model} actions={hpActions()} orientation={f.orientation} />)
    expect(screen.getByTestId('device-card').getAttribute('data-card-kind')).toBe('heat-pump')
    expect(screen.getByTestId('dc-hp-outdoor')).toBeTruthy()
  })

  it('toggles a system mode to its on value and back to off', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-system')
    if (f === undefined) throw new Error('no system fixture')
    const actions = hpActions()
    render(<HeatPumpCard model={f.model} actions={actions} initialScene="system" />)
    fireEvent.click(screen.getByTestId('dc-hp-system-away'))
    expect(actions.onSystemMode).toHaveBeenCalledWith('away', 'off')
    fireEvent.click(screen.getByTestId('dc-hp-system-holiday'))
    expect(actions.onSystemMode).toHaveBeenCalledWith('holiday', 'hm1')
  })

  it('summarises every circuit under the overview and offers a switcher between scenes', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-heat')
    if (f === undefined) throw new Error('no heat fixture')
    render(<HeatPumpCard model={f.model} actions={hpActions()} />)
    expect(screen.getByTestId('dc-hp-circuit-row-hc1').textContent).toContain('20.5° → 21°')
    expect(screen.getByTestId('dc-hp-circuit-row-hc2')).toBeTruthy()
    expect(screen.getByTestId('dc-hp-circuit-row-dhw1')).toBeTruthy()
    expect(screen.getByTestId('dc-scene-switcher')).toBeTruthy()
  })

  it('draws no switcher when the pump has only the overview to show', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-idle')
    if (f === undefined) throw new Error('no idle fixture')
    render(<HeatPumpCard model={{ ...f.model, circuits: [], system: [] }} actions={hpActions()} />)
    expect(screen.queryByTestId('dc-scene-switcher')).toBeNull()
  })

  it('edits circuits as rows up to three and as sub-chips beyond, applying at once', () => {
    const rows = heatPumpFixtures().find((x) => x.id === 'heatpump-scene-circuits')
    const many = heatPumpFixtures().find((x) => x.id === 'heatpump-scene-circuits-4')
    if (rows === undefined || many === undefined) throw new Error('no circuit fixtures')
    const actions = hpActions()
    const first = render(
      <HeatPumpCard model={rows.model} actions={actions} initialScene="circuits" />,
    )
    expect(screen.getByTestId('dc-hp-edit-hc1')).toBeTruthy()
    expect(screen.getByTestId('dc-hp-edit-hc2')).toBeTruthy()
    expect(screen.queryByTestId('dc-hp-circuit-chips')).toBeNull()
    fireEvent.click(within(screen.getByTestId('dc-hp-circuit-hc2-mode')).getByText('Auto'))
    expect(actions.onCircuit).toHaveBeenCalledWith('hc2', 'mode', 'auto')
    first.unmount()
    render(<HeatPumpCard model={many.model} actions={actions} initialScene="circuits" />)
    expect(screen.getByTestId('dc-hp-circuit-chips')).toBeTruthy()
    expect(screen.queryByTestId('dc-hp-edit-hc3')).toBeNull()
    fireEvent.click(within(screen.getByTestId('dc-hp-circuit-chips')).getByText('Zona 3'))
    expect(screen.getByTestId('dc-hp-edit-hc3')).toBeTruthy()
    expect(screen.queryByTestId('dc-hp-edit-hc1')).toBeNull()
  })

  it('a horizontal swipe on the scene moves to the next view, a vertical one does not', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-heat')
    if (f === undefined) throw new Error('no heat fixture')
    render(<HeatPumpCard model={f.model} actions={hpActions()} />)
    const swipe = screen.getByTestId('dc-scene-swipe')
    const touch = (x: number, y: number) => ({
      touches: [{ clientX: x, clientY: y }],
      changedTouches: [{ clientX: x, clientY: y }],
    })
    fireEvent.touchStart(swipe, touch(200, 100))
    fireEvent.touchEnd(swipe, touch(200, 220))
    expect(swipe.getAttribute('data-scene-view')).toBe('overview')
    fireEvent.touchStart(swipe, touch(200, 100))
    fireEvent.touchEnd(swipe, touch(100, 110))
    expect(swipe.getAttribute('data-scene-view')).toBe('circuits')
    fireEvent.touchStart(swipe, touch(100, 100))
    fireEvent.touchEnd(swipe, touch(220, 100))
    expect(swipe.getAttribute('data-scene-view')).toBe('overview')
  })

  it('the switcher is one tab stop; arrows, Home and End step through the scenes', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-heat')
    if (f === undefined) throw new Error('no heat fixture')
    render(<HeatPumpCard model={f.model} actions={hpActions()} />)
    const radios = within(screen.getByTestId('dc-scene-switcher')).getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1'])
    const group = screen.getByTestId('dc-scene-switcher-group')
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByTestId('dc-scene-swipe').getAttribute('data-scene-view')).toBe('circuits')
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1', '-1'])
    fireEvent.keyDown(group, { key: 'End' })
    expect(screen.getByTestId('dc-scene-swipe').getAttribute('data-scene-view')).toBe('system')
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByTestId('dc-scene-swipe').getAttribute('data-scene-view')).toBe('overview')
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(screen.getByTestId('dc-scene-swipe').getAttribute('data-scene-view')).toBe('system')
    fireEvent.keyDown(group, { key: 'Home' })
    expect(screen.getByTestId('dc-scene-swipe').getAttribute('data-scene-view')).toBe('overview')
  })

  it('links each switcher chip to the scene panel it controls', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-heat')
    if (f === undefined) throw new Error('no heat fixture')
    render(<HeatPumpCard model={f.model} actions={hpActions()} />)
    const overview = within(screen.getByTestId('dc-scene-switcher')).getAllByRole('radio')[0]
    const panel = screen.getByTestId('dc-scene-swipe')
    expect(panel.id).not.toBe('')
    expect(overview?.getAttribute('aria-controls')).toBe(panel.id)
  })

  it('ignores a swipe that starts in a horizontally scrolling element, and a cancelled touch', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-scene-circuits-4')
    if (f === undefined) throw new Error('no circuits fixture')
    render(<HeatPumpCard model={f.model} actions={hpActions()} initialScene="circuits" />)
    const swipe = screen.getByTestId('dc-scene-swipe')
    const chips = screen.getByTestId('dc-hp-circuit-chips').parentElement
    if (chips === null) throw new Error('no chips row')
    Object.defineProperty(chips, 'scrollWidth', { value: 400, configurable: true })
    Object.defineProperty(chips, 'clientWidth', { value: 200, configurable: true })
    chips.style.overflowX = 'auto'
    const touch = (x: number) => ({
      touches: [{ clientX: x, clientY: 100 }],
      changedTouches: [{ clientX: x, clientY: 100 }],
    })
    fireEvent.touchStart(chips, touch(100))
    fireEvent.touchEnd(swipe, touch(300))
    expect(swipe.getAttribute('data-scene-view')).toBe('circuits')
    fireEvent.touchStart(swipe, touch(100))
    fireEvent.touchCancel(swipe)
    fireEvent.touchEnd(swipe, touch(300))
    expect(swipe.getAttribute('data-scene-view')).toBe('circuits')
  })

  it('swipes from the overview to the next scene when there is no Circuits scene', () => {
    const f = heatPumpFixtures().find((x) => x.id === 'heatpump-heat')
    if (f === undefined) throw new Error('no heat fixture')
    const model = { ...f.model, circuits: f.model.circuits.filter((c) => c.group === 'hotWater') }
    render(<HeatPumpCard model={model} actions={hpActions()} />)
    const swipe = screen.getByTestId('dc-scene-swipe')
    const touch = (x: number) => ({
      touches: [{ clientX: x, clientY: 100 }],
      changedTouches: [{ clientX: x, clientY: 100 }],
    })
    fireEvent.touchStart(swipe, touch(300))
    fireEvent.touchEnd(swipe, touch(100))
    expect(swipe.getAttribute('data-scene-view')).toBe('hotWater')
  })

  it.each(waterHeaterFixtures().map((f) => [f.id, f] as const))('water %s renders', (_, f) => {
    render(<WaterHeaterCard model={f.model} actions={whActions()} orientation={f.orientation} />)
    expect(screen.getByTestId('device-card').getAttribute('data-card-kind')).toBe('water-heater')
    expect(screen.getByTestId('dc-wh-target')).toBeTruthy()
  })

  it('holds the target and the mode while the heater is off', () => {
    const f = waterHeaterFixtures().find((x) => x.id === 'water-off')
    if (f === undefined) throw new Error('no off fixture')
    render(<WaterHeaterCard model={f.model} actions={whActions()} />)
    expect(screen.getByRole('button', { name: 'Raise target' }).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByTestId('dc-wh-away')).toBeNull()
  })
})

describe('energy system', () => {
  const FLOWS: EnergyFlows = {
    solarW: 4200,
    gridW: -500,
    batteryW: -2600,
    batteryPct: 78,
    houseW: 600,
    heatPumpW: 500,
  }

  it('draws a node per reported power, signed against the bus', () => {
    const nodes = energyNodes(FLOWS, t)
    expect(nodes.map((n) => n.id)).toEqual(['solar', 'grid', 'battery', 'house', 'heatPump'])
    expect(nodes.find((n) => n.id === 'grid')?.label).toBe('Export')
    expect(nodes.find((n) => n.id === 'battery')?.label).toBe('Charging · 78%')
    expect(nodes.find((n) => n.id === 'house')?.watts).toBe(-600)
    const plain = energyNodes({ ...FLOWS, batteryW: null, heatPumpW: null }, t)
    expect(plain.map((n) => n.id)).toEqual(['solar', 'grid', 'house'])
  })

  it('holds a node below the still threshold', () => {
    const grid = energyNodes({ ...FLOWS, gridW: 20 }, t).find((n) => n.id === 'grid')
    expect(grid?.still).toBe(true)
    expect(grid?.label).toBe('Grid')
  })

  it('says where the house draws from when the sun does not produce', () => {
    expect(energySince(FLOWS, t)).toBe('4.2 kW')
    expect(energySince({ ...FLOWS, solarW: 0, batteryW: 1500 }, t)).toBe('from the battery')
    expect(energySince({ ...FLOWS, solarW: 0, batteryW: -2000, gridW: 2500 }, t)).toBe(
      'from the grid',
    )
  })

  it.each(energyFixtures().map((f) => [f.id, f] as const))('%s renders', (_, f) => {
    render(<EnergyCard model={f.model} actions={{}} orientation={f.orientation} />)
    expect(screen.getByTestId('device-card').getAttribute('data-card-kind')).toBe('energy')
    expect(screen.getByTestId('dc-energy-node-solar')).toBeTruthy()
  })

  it('runs the grid into the bus at night and draws no battery without one', () => {
    const night = energyFixtures().find((f) => f.id === 'energy-night')
    const plain = energyFixtures().find((f) => f.id === 'energy-plain')
    if (night === undefined || plain === undefined) throw new Error('missing fixture')
    render(<EnergyCard model={night.model} actions={{}} />)
    const direction = (id: string): string | null =>
      screen.getByTestId(`dc-energy-branch-${id}`).getAttribute('data-direction')
    expect(direction('grid')).toBe('in')
    expect(direction('battery')).toBe('out')
    expect(direction('solar')).toBe('still')
    cleanup()
    render(<EnergyCard model={plain.model} actions={{}} />)
    expect(screen.queryByTestId('dc-energy-node-battery')).toBeNull()
    expect(screen.queryByTestId('dc-energy-node-heatPump')).toBeNull()
  })
})
