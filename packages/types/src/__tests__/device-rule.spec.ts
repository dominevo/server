/** Which devices a rule picks right now (planning#765), and what it could not read. */
import { describe, expect, it } from 'vitest'
import {
  type DeviceRule,
  deviceRuleProblem,
  judgeRule,
  membersSeenBy,
  type RuleDevice,
  type RuleLooker,
} from '../device-rule/device-rule.js'

type Slices = Readonly<Record<string, Readonly<Record<string, unknown>> | null>>

const device = (
  id: number,
  type: string,
  slices: Slices,
  over: Partial<RuleDevice> = {},
): RuleDevice => ({
  id,
  type,
  online: true,
  caps: new Set(Object.keys(slices)),
  slice: (cap) => slices[cap] ?? null,
  ...over,
})
const light = (id: number, on: boolean | null, over?: Partial<RuleDevice>): RuleDevice =>
  device(id, 'light', { switch: on === null ? null : { on, lastChangedAt: 100 + id } }, over)

const outcomes = (rule: DeviceRule, devices: readonly RuleDevice[]) =>
  Object.fromEntries(judgeRule(rule, devices).map((m) => [m.id, m.outcome]))

const LIGHTS_ON: DeviceRule = { kind: 'light', test: 'active' }
const everybody: RuleLooker = { sees: () => true, roomOf: () => null }

describe('a rule', () => {
  it('picks the devices of its kind that pass the test', () => {
    const outlet = device(3, 'switch', { switch: { on: true } })
    expect(outcomes(LIGHTS_ON, [light(1, true), light(2, false), outlet])).toEqual({
      1: 'match',
      2: 'miss',
    })
  })

  it('never reads "off" in a light that did not answer or is offline', () => {
    const inactive: DeviceRule = { kind: 'light', test: 'inactive' }
    const devices = [light(1, null), light(2, false, { online: false }), light(3, false)]
    expect(outcomes(inactive, devices)).toEqual({ 1: 'unread', 2: 'unread', 3: 'match' })
    expect(outcomes(LIGHTS_ON, devices)).toEqual({ 1: 'unread', 2: 'unread', 3: 'miss' })
  })

  it('takes every device that answered when nothing is tested', () => {
    const devices = [light(1, null), light(2, false), light(3, true, { online: false })]
    expect(outcomes({ kind: 'light', test: 'any' }, devices)).toEqual({
      1: 'unread',
      2: 'match',
      3: 'unread',
    })
  })

  it('reads a state by name: a lock that is moving is not locked', () => {
    const lock = (id: number, state: unknown): RuleDevice =>
      device(id, 'lock', { 'lock-control': { state } })
    expect(
      outcomes({ kind: 'lock', test: 'inactive' }, [
        lock(1, 'locked'),
        lock(2, 'unlocked'),
        lock(3, 'unlocking'),
        lock(4, null),
        lock(5, 'unknown'),
      ]),
    ).toEqual({ 1: 'miss', 2: 'match', 3: 'match', 4: 'unread', 5: 'unread' })
  })

  it('compares a number, and a missing one is never 0', () => {
    const sensor = (id: number, temperature: unknown): RuleDevice =>
      device(id, 'sensor', { 'temperature-sensor': { temperature } })
    const cold: DeviceRule = { kind: 'temperature', test: { operator: 'lt', value: 5 } }
    expect(outcomes(cold, [sensor(1, 4), sensor(2, 20), sensor(3, null)])).toEqual({
      1: 'match',
      2: 'miss',
      3: 'unread',
    })
    const between: DeviceRule = {
      kind: 'temperature',
      test: { operator: 'outside', value: [18, 21] },
    }
    expect(outcomes(between, [sensor(1, 4), sensor(2, 20)])).toEqual({ 1: 'match', 2: 'miss' })
  })

  it('finds a low battery in any device, and keeps the last level of an offline one', () => {
    const low: DeviceRule = { kind: 'battery', test: { operator: 'lte', value: 20 } }
    expect(
      outcomes(low, [
        device(1, 'lock', { battery: { level: 12 } }),
        device(2, 'camera', { battery: { level: 8 } }, { online: false }),
        device(3, 'sensor', { battery: { level: null } }),
        device(4, 'sensor', { contact: { entryOpen: true } }),
      ]),
    ).toEqual({ 1: 'match', 2: 'match', 3: 'unread' })
  })

  it('reads power from a plug, and does not wait for energy it never measures', () => {
    const plug = device(1, 'switch', { switch: { on: true }, 'power-meter': { power: 1200 } })
    const silent = device(2, 'switch', { switch: { on: true }, 'power-meter': null })
    expect(outcomes({ kind: 'power', test: { operator: 'gt', value: 1000 } }, [plug])).toEqual({
      1: 'match',
    })
    expect(
      outcomes({ kind: 'energy', test: { operator: 'gt', value: 1 } }, [plug, silent]),
    ).toEqual({ 2: 'unread' })
  })

  it('leaves out a thermostat that has no humidity', () => {
    const climate = (id: number, slice: Slices[string]): RuleDevice =>
      device(id, 'climate', { 'climate-control': slice ?? null })
    const humid: DeviceRule = { kind: 'humidity', test: { operator: 'gt', value: 60 } }
    expect(
      outcomes(humid, [
        climate(1, { currentTemp: 20, currentHumidity: null }),
        climate(2, { currentTemp: 20, currentHumidity: 70 }),
      ]),
    ).toEqual({ 2: 'match' })
    expect(
      outcomes({ kind: 'temperature', test: { operator: 'gt', value: 30 } }, [
        climate(1, { currentTemp: null, currentHumidity: null }),
      ]),
    ).toEqual({ 1: 'unread' })
  })

  it('counts a battery once when the device it is folded under shows the same one', () => {
    const battery = (id: number, level: number, parentId?: number): RuleDevice =>
      device(id, 'sensor', { battery: { level } }, { parentId })
    const low: DeviceRule = { kind: 'battery', test: { operator: 'lt', value: 20 } }
    const members = judgeRule(low, [battery(1, 9), battery(2, 9, 1), battery(3, 5, 1)])
    const ids = (sees: RuleLooker['sees']) =>
      membersSeenBy(low, members, { ...everybody, sees }, new Map()).map((m) => m.id)
    expect(ids(() => true)).toEqual([1, 3])
    // Somebody who sees only the inner device still gets it.
    expect(ids((id) => id === 2)).toEqual([2])
  })

  it('gives a person nothing of a device they do not see', () => {
    const members = judgeRule(LIGHTS_ON, [light(1, true), light(2, null)])
    const seen = (sees: RuleLooker['sees']) =>
      membersSeenBy(LIGHTS_ON, members, { ...everybody, sees }, new Map()).map((m) => m.id)
    expect(seen((id) => id === 1)).toEqual([1])
    expect(seen(() => false)).toEqual([])
  })

  it('keeps to rooms, and a room holds the rooms inside it', () => {
    const parents = new Map<string, string | null>([
      ['ground', null],
      ['kitchen', 'ground'],
      ['bedroom', null],
    ])
    const members = judgeRule(LIGHTS_ON, [light(1, true), light(2, true), light(3, true)])
    const rooms = new Map([
      [1, 'kitchen'],
      [2, 'bedroom'],
    ])
    const looker: RuleLooker = { ...everybody, roomOf: (id) => rooms.get(id) ?? null }
    const picked = (mode: 'only' | 'except', ids: readonly string[]) => {
      const rule: DeviceRule = { ...LIGHTS_ON, rooms: { mode, ids: [...ids] } }
      return membersSeenBy(rule, members, looker, parents).map((m) => m.id)
    }
    expect(picked('only', ['ground'])).toEqual([1])
    expect(picked('except', ['ground'])).toEqual([2, 3])
    expect(picked('only', ['gone'])).toEqual([])
  })

  it('ends on rooms that hold each other', () => {
    const loop = new Map([
      ['a', 'b'],
      ['b', 'a'],
    ])
    const rule: DeviceRule = { ...LIGHTS_ON, rooms: { mode: 'only', ids: ['c'] } }
    const members = judgeRule(rule, [light(1, true)])
    expect(membersSeenBy(rule, members, { ...everybody, roomOf: () => 'a' }, loop)).toEqual([])
  })

  it('hands on what a list is sorted by', () => {
    expect(judgeRule(LIGHTS_ON, [light(1, true)])).toEqual([
      { id: 1, outcome: 'match', value: null, changedAt: 101 },
    ])
  })
})

describe('what is wrong with a rule', () => {
  it.each<[string, unknown]>([
    ['an unknown kind', { kind: 'unicorn', test: 'any' }],
    ['a number asked of a light', { kind: 'light', test: { operator: 'gt', value: 1 } }],
    ['on or off asked of a temperature', { kind: 'temperature', test: 'active' }],
    [
      'a range that is one number',
      { kind: 'temperature', test: { operator: 'between', value: 1 } },
    ],
    ['a range upside down', { kind: 'temperature', test: { operator: 'between', value: [9, 1] } }],
    ['a limit that is a range', { kind: 'temperature', test: { operator: 'lt', value: [1, 9] } }],
    ['numbers of mixed quantities', { kind: 'numeric', test: { operator: 'lt', value: 1 } }],
    ['no room', { kind: 'light', test: 'any', rooms: { mode: 'only', ids: [] } }],
    [
      'too many rooms',
      {
        kind: 'light',
        test: 'any',
        rooms: { mode: 'only', ids: Array.from({ length: 101 }, (_, i) => `r${i}`) },
      },
    ],
    ['nothing', null],
  ])('refuses %s', (_name, rule) => {
    expect(deviceRuleProblem(rule)).toEqual(expect.any(String))
  })

  it('accepts what the editor writes', () => {
    expect(deviceRuleProblem({ kind: 'light', test: 'active' })).toBeNull()
    expect(
      deviceRuleProblem({
        kind: 'battery',
        test: { operator: 'lte', value: 20 },
        rooms: { mode: 'except', ids: ['garage'] },
      }),
    ).toBeNull()
    expect(
      deviceRuleProblem({ kind: 'temperature', test: { operator: 'outside', value: [18, 21] } }),
    ).toBeNull()
  })
})
