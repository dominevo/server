/**
 * A condition is true, false or NOT KNOWN (D1287). What cannot be read never
 * decides a tree on its own: a NOT over it is not known, and only a tree that
 * is true passes. Each case names the operator-visible difference.
 */
import { describe, expect, it } from 'vitest'
import { collectWhenMirrorSources, ConditionMirror, evaluateWhenTree } from '../condition-eval.js'
import { HoldTracker } from '../hold.js'
import { evaluateStepCondition } from '../step-condition.js'
import type { AutomationWhen } from '../when.js'

/** Device 1 is hot (true), device 2 is cold (false), device 3 was never read. */
const SLICES: Readonly<Record<number, object>> = {
  1: { value: 30 },
  2: { value: 10 },
}

const hot = (deviceId: number): AutomationWhen => ({
  kind: 'device-is',
  deviceId,
  cap: 'sensor',
  fieldPath: 'value',
  operator: 'gt',
  value: 20,
})
const T = hot(1)
const F = hot(2)
const U = hot(3)
const not = (child: AutomationWhen): AutomationWhen => ({ kind: 'not', child })
const all = (...children: AutomationWhen[]): AutomationWhen => ({
  kind: 'all',
  children,
})
const any = (...children: AutomationWhen[]): AutomationWhen => ({
  kind: 'any',
  children,
})

function mirrorOf(when: AutomationWhen, slices: Readonly<Record<number, object>> = SLICES) {
  const mirror = new ConditionMirror(collectWhenMirrorSources(when))
  for (const [id, slice] of Object.entries(slices)) mirror.apply(Number(id), 'sensor', slice)
  return mirror
}

function judge(when: AutomationWhen, slices?: Readonly<Record<number, object>>) {
  const { result, pass } = evaluateWhenTree(when, mirrorOf(when, slices), 0)
  expect(pass).toBe(result === 'true')
  return result
}

describe('the truth tables', () => {
  it.each<[string, AutomationWhen, string]>([
    ['a leaf that was never read', U, 'unknown'],
    ['not true', not(T), 'false'],
    ['not false', not(F), 'true'],
    ['not unknown', not(U), 'unknown'],
    ['not not unknown', not(not(U)), 'unknown'],
    ['all: unknown then false', all(U, F), 'false'],
    ['all: false then unknown', all(F, U), 'false'],
    ['all: unknown then true', all(U, T), 'unknown'],
    ['all: true then unknown', all(T, U), 'unknown'],
    ['any: unknown then true', any(U, T), 'true'],
    ['any: true then unknown', any(T, U), 'true'],
    ['any: unknown then false', any(U, F), 'unknown'],
    ['any: false then unknown', any(F, U), 'unknown'],
    ['not all with a false', not(all(U, F)), 'true'],
    ['not any with a true', not(any(U, T)), 'false'],
    ['a NOT beside a true', all(T, not(U)), 'unknown'],
  ])('%s', (_name, when, expected) => {
    expect(judge(when)).toBe(expected)
  })
})

describe('what counts as not known', () => {
  const leaf = (
    operator: 'gt' | 'eq' | 'ne',
    value: number | boolean | string,
  ): AutomationWhen => ({
    kind: 'device-is',
    deviceId: 1,
    cap: 'sensor',
    fieldPath: 'value',
    operator,
    value,
  })

  it('an empty reading is not a number and not an on/off answer', () => {
    const empty = { 1: { value: null } }
    expect(judge(not(leaf('gt', 20)), empty)).toBe('unknown')
    expect(judge(leaf('ne', 20), empty)).toBe('unknown')
    expect(judge(not(leaf('eq', true)), empty)).toBe('unknown')
  })

  it('an empty CHOICE is an answer: nothing is chosen', () => {
    const none = { 1: { value: null } }
    expect(judge(leaf('eq', 'sleep'), none)).toBe('false')
    expect(judge(not(leaf('eq', 'sleep')), none)).toBe('true')
  })

  const expression = (expr: string): AutomationWhen => ({
    kind: 'expression',
    expr,
    bindings: {
      a: {
        kind: 'global',
        sourceStableId: 'x:1',
        cap: 'sensor',
        fieldPath: 'value',
      },
    },
  })
  async function judgeExpression(expr: string, slice: object | undefined) {
    const when = not(expression(expr))
    const mirror = new ConditionMirror(collectWhenMirrorSources(when))
    await mirror.refresh({
      fetchSlice: async () => slice,
      fetchStableIds: async () => new Map([['x:1', 1]]),
    })
    return evaluateWhenTree(when, mirror, 0)
  }

  it('an expression over an unread value, or one that cannot be computed, is not known', async () => {
    expect((await judgeExpression('a > 5', undefined)).unknown).toBe(true)
    const failed = await judgeExpression('a * 2 > 5', { value: null })
    expect(failed).toMatchObject({ result: 'unknown', pass: false })
    expect((await judgeExpression('a > 5', { value: 1 })).pass).toBe(true)
  })

  it('a value whose unit was never converted cannot be compared', () => {
    const when: AutomationWhen = not({
      kind: 'device-is',
      deviceId: 1,
      cap: 'sensor',
      fieldPath: 'value',
      operator: 'gt',
      value: { value: 1, unit: 'kg' },
    })
    expect(judge(when)).toBe('unknown')
  })

  it('a hold whose start was not seen is not known, but a value that is false NOW is false', () => {
    const held = (deviceId: number): AutomationWhen => ({
      ...hot(deviceId),
      kind: 'device-is',
      deviceId,
      cap: 'sensor',
      fieldPath: 'value',
      operator: 'gt',
      value: 20,
      for: { ms: 60_000, mode: 'held' },
    })
    const on = not(held(1))
    const off = not(held(2))
    // the first observation finds it already true: how long it has held is not known
    expect(evaluateWhenTree(on, mirrorOf(on), 0, { holds: new HoldTracker() })).toMatchObject({
      pass: false,
      unknown: true,
    })
    expect(evaluateWhenTree(off, mirrorOf(off), 0)).toMatchObject({
      pass: true,
      unknown: false,
    })
  })
})

describe('a run by hand', () => {
  const press: AutomationWhen = { kind: 'manual' }
  const run = (when: AutomationWhen) =>
    evaluateWhenTree(when, mirrorOf(when), 0, { triggerSkipped: true })

  it('a skipped trigger stays neutral beside an unknown, and alone it passes', () => {
    expect(run(all(press, U))).toMatchObject({ pass: false, unknown: true })
    expect(run(all(press, not(U)))).toMatchObject({
      pass: false,
      unknown: true,
    })
    expect(run(all(press, T))).toMatchObject({ pass: true, unknown: false })
    expect(run(press)).toMatchObject({ pass: true, unknown: false })
  })
})

describe('the trace says which part was not known', () => {
  it('marks the leaf, the NOT and the block, and still judges the siblings after it', () => {
    const when = all(not(U), T)
    const { nodes } = evaluateWhenTree(when, mirrorOf(when), 0)
    expect(nodes.map((n) => [n.path, n.outcome])).toEqual([
      ['when', 'unknown'],
      ['when.0', 'unknown'],
      ['when.0.0', 'unknown'],
      ['when.1', 'pass'],
    ])
    expect(nodes[0]?.reason).toBe('when.0 is not known → not known')
    expect(nodes[1]?.reason).toBe('not (not known) → not known')
    expect(nodes[2]?.reason).toBe('value is not known')
  })
})

describe('a step condition', () => {
  const read = (when: AutomationWhen) =>
    evaluateStepCondition(when, {
      fetchSlice: async (deviceId) => SLICES[deviceId],
      fetchStableIds: async () => new Map(),
    })

  it('answers when what is known decides, whatever the order', async () => {
    expect((await read(any(U, T))).result).toBe('true')
    expect((await read(all(U, F))).result).toBe('false')
  })

  it('names the state it could not read', async () => {
    expect(await read(all(T, not(U)))).toEqual({
      result: 'unknown',
      observedFalse: false,
      reason: 'a state the condition reads is not known (value is not known)',
    })
  })
})

/**
 * "No value" is an answer, an unread field is not. Neither lets anything act; only the answer says
 * that the condition does not hold now.
 */
describe('a device that answers "no value" and a value that was not read', () => {
  const film = {
    kind: 'device-is',
    deviceId: 1,
    cap: 'sensor',
    fieldPath: 'value',
    operator: 'gt',
    value: 20,
  } as const satisfies AutomationWhen
  const empty = { 1: { value: null } }
  const unread = { 1: {} }
  const fields = (when: AutomationWhen, slices: Readonly<Record<number, object>>) => {
    const { result, unknown, observedFalse } = evaluateWhenTree(when, mirrorOf(when, slices), 0)
    return { result, unknown, observedFalse }
  }
  const differs = { ...film, operator: 'ne', value: 0 } as const satisfies AutomationWhen

  it.each<[string, AutomationWhen, Readonly<Record<number, object>>, boolean]>([
    ['an empty number', film, empty, true],
    ['an empty number that must differ', differs, empty, false],
    ['NOT over an empty number that must differ', not(differs), empty, true],
    ['all: empty that must differ beside empty', all(differs, film), empty, true],
    ['any: empty that must differ beside empty', any(film, differs), empty, false],
    ['an unread number', film, unread, false],
    ['NOT over an empty number', not(film), empty, false],
    ['NOT over an unread number', not(film), unread, false],
    ['NOT NOT over an empty number', not(not(film)), empty, true],
    ['all: empty beside true', all(film, hot(2)), { ...empty, 2: { value: 30 } }, true],
    ['all: empty beside unread', all(hot(3), film), empty, true],
    ['any: empty beside unread', any(film, hot(3)), empty, false],
    ['any: empty beside false', any(film, F), { ...empty, 2: { value: 10 } }, true],
  ])('%s is not known, and is it seen not to hold: %#', (_name, when, slices, observedFalse) => {
    // `unknown` leaves the edge of a stored automation alone: never while it is seen not to hold
    expect(fields(when, slices)).toEqual({
      result: 'unknown',
      unknown: !observedFalse,
      observedFalse,
    })
  })

  it('a false tree does not hold, a true one does', () => {
    expect(fields(F, SLICES)).toEqual({ result: 'false', unknown: false, observedFalse: true })
    expect(fields(T, SLICES)).toEqual({ result: 'true', unknown: false, observedFalse: false })
  })

  it('the trace tells the two apart', () => {
    const reasonOf = (slices: Readonly<Record<number, object>>) =>
      evaluateWhenTree(film, mirrorOf(film, slices), 0).nodes[0]?.reason
    expect(reasonOf(empty)).toBe('value is empty: the device answers that it has no value')
    expect(reasonOf(unread)).toBe('value is not known')
  })

  /** Minute by minute: what the device says, and what a 10 minute `for` makes of it. */
  const MIN = 60_000
  function hold(mode: 'held' | 'stable', ...steps: ReadonlyArray<readonly [number, object]>) {
    const when: AutomationWhen = { ...film, for: { ms: 10 * MIN, mode } }
    const mirror = mirrorOf(when, {})
    const holds = new HoldTracker()
    return steps.map(([minute, slice]) => {
      mirror.apply(1, 'sensor', slice)
      const { result, holdDueInMs } = evaluateWhenTree(when, mirror, minute * MIN, { holds })
      const due = holdDueInMs === undefined ? '' : ` ${holdDueInMs / MIN}`
      return result === 'false' ? `false${due}` : result
    })
  }
  const v = (value: number | null) => ({ value })

  it.each(['held', 'stable'] as const)('an empty number starts a %s clock again', (mode) => {
    expect(hold(mode, [0, v(10)], [1, v(30)], [8, v(null)], [15, v(30)], [25, v(30)])).toEqual([
      'false',
      'false 10',
      'unknown',
      'false 10',
      'true',
    ])
  })

  it.each([
    'held',
    'stable',
  ] as const)('a %s clock stands still while the value is unread', (mode) => {
    const said = hold(
      mode,
      [0, v(10)],
      [1, v(30)],
      [5, {}],
      [300, {}],
      [600, v(30)],
      [605, v(30)],
      [606, v(30)],
    )
    expect(said).toEqual(['false', 'false 10', 'unknown', 'unknown', 'false 6', 'false 1', 'true'])
  })

  it('a value that comes back different starts the clock again', () => {
    expect(hold('held', [0, v(10)], [1, v(30)], [5, {}], [60, v(10)], [61, v(30)])).toEqual([
      'false',
      'false 10',
      'unknown',
      'false',
      'false 10',
    ])
    expect(hold('stable', [0, v(10)], [1, v(30)], [5, {}], [60, v(31)])).toEqual([
      'false',
      'false 10',
      'unknown',
      'false 10',
    ])
  })

  it('a hold that was met before the value went away is met when it comes back the same', () => {
    expect(hold('held', [0, v(10)], [1, v(30)], [11, v(30)], [12, {}], [60, v(30)])).toEqual([
      'false',
      'false 10',
      'true',
      'unknown',
      'true',
    ])
  })

  it('a clock whose start nobody saw stands still too', () => {
    expect(hold('held', [0, v(30)], [5, {}], [100, v(30)], [105, v(30)])).toEqual([
      'unknown',
      'unknown',
      'unknown',
      'true',
    ])
  })
})

describe('the clock of a computed condition', () => {
  const when: AutomationWhen = {
    kind: 'expression',
    expr: 'a > 20',
    for: { ms: 600, mode: 'held' },
    bindings: {
      a: { kind: 'global', sourceStableId: 'x:1', cap: 'sensor', fieldPath: 'value' },
    },
  }

  it.each<[string, object, string]>([
    ['starts again on an empty input', { value: null }, 'false 600'],
    ['stands still on an unread one', {}, 'false 500'],
  ])('%s', async (_name, gap, after) => {
    const mirror = new ConditionMirror(collectWhenMirrorSources(when))
    await mirror.refresh({
      fetchSlice: async () => ({ value: 10 }),
      fetchStableIds: async () => new Map([['x:1', 1]]),
    })
    const holds = new HoldTracker()
    const at = (now: number, slice: object) => {
      mirror.apply(1, 'sensor', slice)
      return evaluateWhenTree(when, mirror, now, { holds })
    }
    at(0, { value: 10 })
    at(100, { value: 30 })
    expect(at(200, gap)).toMatchObject({ result: 'unknown', pass: false })
    const back = at(5_000, { value: 30 })
    expect(back.pass ? 'true' : `false ${back.holdDueInMs}`).toBe(after)
  })
})
