/**
 * A thermostat slice carries several properties under ONE interface
 * (targetSetpoint + thermostatMode on Alexa.ThermostatController). Each is
 * remembered on its own: the same slice twice is one post, and a change of
 * only the mode is one post — not an alternation that never matches.
 */
import { describe, expect, it } from 'vitest'
import type { StateReport } from '../state-reports/state-change-map.js'
import { StateChangeReporter } from '../state-reports/state-change-reporter.js'
import { quietLogger } from './helpers/fake-device-api.js'

const EXPORTED = { 7: ['7__dev'] }

function setup() {
  const posted: StateReport[] = []
  const reporter = new StateChangeReporter({
    eventBus: { subscribe: () => () => {} } as never,
    getExportedEndpoints: () => EXPORTED,
    reportConnectivity: async () => {},
    postStateChange: async (r) => {
      posted.push(r)
    },
    postHeldMotion: async () => {},
    logger: quietLogger,
  })
  return { reporter, posted }
}

const thermostat = (mode: string, target = 21) => ({
  deviceId: 7,
  capName: 'climate-control',
  slice: {
    mode,
    availableModes: ['off', 'heat', 'cool'],
    fanMode: '',
    availableFanModes: [],
    preset: '',
    availablePresets: [],
    target,
    targetHigh: null,
    targetLow: null,
    currentTemp: null,
    minTemp: 5,
    maxTemp: 30,
    tempStep: 0.5,
  },
})

const thermostatPosts = (posted: readonly StateReport[]) =>
  posted.filter((r) => r.interfaceName === 'Alexa.ThermostatController')

describe('thermostat reports are remembered per property', () => {
  it('the same slice delivered twice posts nothing the second time', async () => {
    const { reporter, posted } = setup()
    await reporter.onChange(thermostat('heat'))
    const first = thermostatPosts(posted).length
    expect(first).toBeGreaterThan(0)
    await reporter.onChange(thermostat('heat'))
    expect(thermostatPosts(posted)).toHaveLength(first)
  })

  it('a change of only the mode posts exactly one report', async () => {
    const { reporter, posted } = setup()
    await reporter.onChange(thermostat('heat'))
    const before = thermostatPosts(posted).length
    await reporter.onChange(thermostat('cool'))
    const after = thermostatPosts(posted)
    expect(after).toHaveLength(before + 1)
    expect(after.at(-1)?.properties[0]?.name).toBe('thermostatMode')
  })

  it('reconcile with an unchanged state finds no drift', async () => {
    const { reporter, posted } = setup()
    await reporter.onChange(thermostat('heat'))
    const before = posted.length
    expect(await reporter.reconcile(thermostat('heat'))).toBe(0)
    expect(posted).toHaveLength(before)
  })
})
