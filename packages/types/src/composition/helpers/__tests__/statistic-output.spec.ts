/**
 * What a statistic compiles to (planning#1804): the quantity comes from the
 * source FIELD, so a temperature out of a device with many values is a
 * temperature sensor. A count or a change is not a reading of that kind.
 */
import { describe, expect, it } from 'vitest'
import { DeviceRole } from '../../../device/device-type.js'
import type { Composition } from '../../composition.js'
import { compileHelper, keptStatisticOutput } from '../compile.js'
import type { StatisticStat } from '../history-math.js'
import { helperSaveProblems } from '../save.js'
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

function typedBody(spec: StatisticHelperSpec): Composition {
  const result = compileHelper(spec)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.composition
}

/** The body the template wrote before: a bare number, whatever the source says. */
function numberBody(spec: StatisticHelperSpec): Composition {
  const typed = typedBody(spec)
  const [first, ...rest] = typed.features
  if (typed.target.kind !== 'new' || first === undefined || first.kind !== 'fields') {
    throw new Error('unexpected shape')
  }
  const value = Object.values(first.fields)[0]
  const clock = first.fields['lastFetchedAt']
  if (value === undefined || clock === undefined) throw new Error('unexpected fields')
  return {
    ...typed,
    target: { ...typed.target, role: DeviceRole.NumericSensor },
    features: [
      { kind: 'fields', cap: 'numeric-sensor', fields: { value, lastFetchedAt: clock } },
      ...rest,
    ],
  }
}

describe('a stored helper that still publishes a number', () => {
  const before = statistic('weather-station', 'temperature', 'max')
  const moved: StatisticHelperSpec = {
    ...before,
    source: { ...before.source, source: { addonId: 'demo', stableId: 'folded' } },
  }
  const codes = (next: Composition, stored: Composition | null) =>
    helperSaveProblems(next, new Map(), stored).map((p) => p.code)

  it('stays valid, also with its source re-pointed', () => {
    expect(codes(numberBody(before), numberBody(before))).toEqual([])
    expect(codes(numberBody(moved), numberBody(before))).toEqual([])
  })

  it('a new helper, or one that is already a temperature, may not be a number', () => {
    expect(codes(numberBody(before), null)).toEqual(['helper-mismatch'])
    expect(codes(numberBody(before), typedBody(before))).toEqual(['helper-mismatch'])
  })

  it('an edit of it keeps the number, and no other edit is touched', () => {
    expect(keptStatisticOutput(numberBody(before), typedBody(moved))).toEqual(numberBody(moved))
    expect(keptStatisticOutput(null, typedBody(moved))).toEqual(typedBody(moved))
    expect(keptStatisticOutput(typedBody(before), typedBody(moved))).toEqual(typedBody(moved))
  })
})
