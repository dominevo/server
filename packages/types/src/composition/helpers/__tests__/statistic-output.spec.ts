/**
 * What a statistic compiles to (planning#1804): the quantity comes from the
 * source FIELD, so a temperature out of a device with many values is a
 * temperature sensor. A count or a change is not a reading of that kind.
 */
import { describe, expect, it } from 'vitest'
import { DeviceRole } from '../../../device/device-type.js'
import { compileHelper } from '../compile.js'
import type { StatisticStat } from '../history-math.js'
import type { StatisticHelperSpec } from '../spec.js'

function statistic(cap: string, fieldPath: string, stat: StatisticStat): StatisticHelperSpec {
  return {
    kind: 'statistic',
    stat,
    window: { kind: 'rolling', span: '24h' },
    source: { source: { addonId: 'demo', stableId: 'station' }, cap, fieldPath },
  }
}

function output(spec: StatisticHelperSpec) {
  const compiled = compileHelper(spec)
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems))
  const { target, features } = compiled.composition
  const first = features[0]
  if (target.kind !== 'new' || first === undefined || first.kind !== 'fields') {
    throw new Error('unexpected shape')
  }
  return { role: target.role, cap: first.cap, fields: Object.keys(first.fields) }
}

describe('statistic output', () => {
  it.each(['min', 'max', 'mean'] as const)('the %s of a temperature is a temperature', (stat) => {
    expect(output(statistic('weather-station', 'temperature', stat))).toEqual({
      role: DeviceRole.TemperatureSensor,
      cap: 'temperature-sensor',
      fields: ['temperature', 'lastFetchedAt'],
    })
  })

  it('the mean of a humidity is a humidity', () => {
    expect(output(statistic('weather-station', 'humidity', 'mean'))).toEqual({
      role: DeviceRole.HumiditySensor,
      cap: 'humidity-sensor',
      fields: ['humidity', 'lastFetchedAt'],
    })
  })

  it.each(['count', 'change'] as const)('a %s of a temperature stays a number', (stat) => {
    expect(output(statistic('weather-station', 'temperature', stat))).toEqual({
      role: DeviceRole.NumericSensor,
      cap: 'numeric-sensor',
      fields: ['value', 'lastFetchedAt'],
    })
  })

  it('another quantity, or none on the field, stays a number', () => {
    for (const [cap, fieldPath] of [
      ['weather-station', 'pressure'],
      ['numeric-sensor', 'value'],
    ] as const) {
      expect(output(statistic(cap, fieldPath, 'mean')).cap).toBe('numeric-sensor')
    }
  })
})
