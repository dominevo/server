import type { ClimateControlStatus } from '@dominevo/types'
import type { HmDataPoint } from 'nodehomematic'
import { describe, expect, it } from 'vitest'
import { COLD_CLIMATE } from '../devices/hm-cold-start.js'
import { hmClimateLimits, withHmClimateLimits } from '../devices/hm-climate-limits.js'
import { hmDevice } from './hm-test-fixtures.js'

const ADDRESS = 'DEV0000001'
const CHANNEL = `${ADDRESS}:1`

function setpoint(limits: { readonly min?: number; readonly max?: number }): HmDataPoint {
  return {
    id: 'dp:set_point_temperature',
    parameter: 'SET_POINT_TEMPERATURE',
    type: 'FLOAT',
    value: 21,
    readable: true,
    writable: true,
    hasEvents: true,
    ...limits,
  }
}

function thermostat(points: readonly HmDataPoint[]) {
  return hmDevice({
    address: ADDRESS,
    type: 'THERMOSTAT',
    channels: [
      {
        address: CHANNEL,
        index: 1,
        type: 'HEATING_CLIMATECONTROL_TRANSCEIVER',
        dataPoints: points,
      },
    ],
  })
}

describe('hmClimateLimits', () => {
  it('reads the limits from the setpoint description, the off setpoint excluded', () => {
    const limits = hmClimateLimits(thermostat([setpoint({ min: 4.5, max: 30.5 })]), CHANNEL, 0.5)
    expect(limits).toEqual({ minTemp: 5, maxTemp: 30.5, tempStep: 0.5 })
  })

  it('follows what the device says, not a fixed range', () => {
    const limits = hmClimateLimits(thermostat([setpoint({ min: 5, max: 28 })]), CHANNEL, 0.5)
    expect(limits).toEqual({ minTemp: 5.5, maxTemp: 28, tempStep: 0.5 })
  })

  it('publishes no limit the description does not carry', () => {
    expect(hmClimateLimits(thermostat([setpoint({})]), CHANNEL, 0.5)).toEqual({
      minTemp: null,
      maxTemp: null,
      tempStep: 0.5,
    })
    expect(hmClimateLimits(thermostat([setpoint({ max: 30.5 })]), CHANNEL, 0.5)).toEqual({
      minTemp: null,
      maxTemp: 30.5,
      tempStep: 0.5,
    })
  })

  it('names no minimum when the step is unknown: the off setpoint cannot be stepped over', () => {
    expect(hmClimateLimits(thermostat([setpoint({ min: 4.5, max: 30.5 })]), CHANNEL, null)).toEqual(
      {
        minTemp: null,
        maxTemp: 30.5,
        tempStep: null,
      },
    )
  })

  it('answers unknown when the description cannot be read', () => {
    expect(hmClimateLimits(null, CHANNEL, 0.5)).toBeNull()
    expect(hmClimateLimits(thermostat([]), CHANNEL, 0.5)).toBeNull()
    expect(hmClimateLimits(thermostat([setpoint({ min: 4.5 })]), `${ADDRESS}:2`, 0.5)).toBeNull()
  })
})

describe('withHmClimateLimits', () => {
  const slice: ClimateControlStatus = { ...COLD_CLIMATE, target: 21 }

  it('adds the limits to a slice that has none', () => {
    const next = withHmClimateLimits(slice, { minTemp: 5, maxTemp: 30.5, tempStep: 0.5 })
    expect(next).toMatchObject({ target: 21, minTemp: 5, maxTemp: 30.5, tempStep: 0.5 })
  })

  it('keeps the slice, and the limits it holds, when the description is unknown', () => {
    const held = { ...slice, minTemp: 5, maxTemp: 30.5, tempStep: 0.5 }
    expect(withHmClimateLimits(held, null)).toBe(held)
  })

  it('returns the same slice when nothing changed', () => {
    const held = { ...slice, minTemp: 5, maxTemp: 30.5, tempStep: 0.5 }
    expect(withHmClimateLimits(held, { minTemp: 5, maxTemp: 30.5, tempStep: 0.5 })).toBe(held)
    expect(withHmClimateLimits(slice, { minTemp: null, maxTemp: null, tempStep: null })).toBe(slice)
  })
})
