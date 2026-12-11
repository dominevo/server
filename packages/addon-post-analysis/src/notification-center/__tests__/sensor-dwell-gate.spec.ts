import { NcRuleInputSchema, type NcRule } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { describe, expect, it } from 'vitest'
import { readDwellGate, dwellRuleIsGated, type DwellGateDeps } from '../sensor-dwell-gate.js'

const NOW = 1_800_000_000_000

function rule(extra: Record<string, unknown>): NcRule {
  return {
    ...NcRuleInputSchema.parse({
      name: 'r',
      delivery: 'device-event',
      targets: [{ targetId: 't' }],
      conditions: {
        sensorKinds: ['contact'],
        sensorDwell: { state: 'raised', afterSec: 60 },
        ...extra,
      },
    }),
    id: 'r1',
    enabled: true,
  } as NcRule
}
const STATE = { deviceState: { deviceId: 42, states: ['Armed_Away'] } }
const RAIN = {
  deviceReading: {
    deviceId: 9,
    cap: 'weather-station',
    fieldPath: 'rainRate',
    operator: 'gt',
    value: 0.2,
  },
}
const wet = (rate: unknown) => ({ 'weather-station': { rainRate: rate, lastFetchedAt: NOW } })

function deps(over: Partial<DwellGateDeps> = {}): DwellGateDeps {
  return {
    logger: makeSilentLogger(),
    now: () => NOW,
    readDeviceStates: async () => new Map([[42, 'armed_away']]),
    readSlices: async () => wet(2),
    stateLookup: (read) => (id) => {
      const state = read(id)
      return state === undefined ? undefined : [state]
    },
    ...over,
  }
}

describe('readDwellGate', () => {
  it('a rule with no gate is open and reads nothing', async () => {
    const never = async (): Promise<never> => {
      throw new Error('must not read')
    }
    expect(dwellRuleIsGated(rule({}))).toBe(false)
    expect(
      await readDwellGate(rule({}), deps({ readDeviceStates: never, readSlices: never })),
    ).toBe(true)
  })

  it('reads both gates fresh and hands the answers to the engine caches', async () => {
    const noted: string[] = []
    const answer = await readDwellGate(
      rule({ ...STATE, ...RAIN }),
      deps({
        noteState: (id, state) => noted.push(`state:${id}:${state}`),
        noteSlices: (id) => noted.push(`slices:${id}`),
      }),
    )
    expect(answer).toBe(true)
    expect(noted).toEqual(['state:42:armed_away', 'slices:9'])
  })

  it('false when either gate reads false, and false outranks an unreadable one', async () => {
    expect(await readDwellGate(rule(RAIN), deps({ readSlices: async () => wet(0) }))).toBe(false)
    expect(
      await readDwellGate(
        rule(STATE),
        deps({ readDeviceStates: async () => new Map([[42, 'disarmed']]) }),
      ),
    ).toBe(false)
    expect(
      await readDwellGate(
        rule({ ...STATE, ...RAIN }),
        deps({
          readDeviceStates: async () => new Map([[42, 'disarmed']]),
          readSlices: async () => null,
        }),
      ),
    ).toBe(false)
  })

  it('null when a gate cannot be read: failed read, missing field, stale slice, no reader', async () => {
    expect(await readDwellGate(rule(RAIN), deps({ readSlices: async () => null }))).toBeNull()
    expect(await readDwellGate(rule(RAIN), deps({ readSlices: async () => wet(null) }))).toBeNull()
    expect(
      await readDwellGate(
        rule(RAIN),
        deps({
          readSlices: async () => ({
            'weather-station': { rainRate: 3, lastFetchedAt: NOW - 3_600_000 },
          }),
        }),
      ),
    ).toBeNull()
    expect(
      await readDwellGate(rule(STATE), deps({ readDeviceStates: async () => new Map() })),
    ).toBeNull()
    expect(
      await readDwellGate(
        rule(STATE),
        deps({ readDeviceStates: async () => Promise.reject(new Error('x')) }),
      ),
    ).toBeNull()
    const { readSlices: _drop, ...unwired } = deps()
    expect(await readDwellGate(rule(RAIN), unwired)).toBeNull()
  })
})
