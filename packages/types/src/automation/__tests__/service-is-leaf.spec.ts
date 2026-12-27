/** "is", for a value of a service: judged like a device value, and not known for every reason the hub gives. */
import { describe, expect, it } from 'vitest'
import {
  type ServiceReason,
  ServiceReasonSchema,
  type ServiceValueAnswer,
  type ServiceValueRef,
} from '../../service/refs.js'
import {
  ConditionMirror,
  collectWhenMirrorSources,
  evaluateWhenTree,
  hasHoldLeaves,
  observeHoldLeaves,
} from '../condition-eval.js'
import { HoldTracker } from '../hold.js'
import { serviceRefKey } from '../service-values.js'
import { evaluateStepCondition } from '../step-condition.js'
import {
  type AutomationWhen,
  AutomationWhenSchema,
  LEAF_SERVICE_REF_FIELD,
  type ServiceIsLeaf,
  serviceLeavesOf,
} from '../when.js'

const RAIN: ServiceValueRef = {
  service: 'weather',
  item: 'home',
  value: 'rain.chance',
  args: { when: 'tomorrow' },
}
const leaf = (over: Partial<ServiceIsLeaf> = {}): ServiceIsLeaf => ({
  kind: 'service-is',
  ref: RAIN,
  operator: 'gte',
  value: 60,
  ...over,
})
const said = (value: ServiceValueAnswer['value'], reason?: ServiceReason): ServiceValueAnswer => ({
  value,
  quantity: null,
  display: null,
  ...(reason === undefined ? {} : { reason }),
  asOfMs: 0,
  freshUntilMs: 0,
})

async function mirrorOf(when: AutomationWhen, answer: ServiceValueAnswer | undefined) {
  const mirror = new ConditionMirror(collectWhenMirrorSources(when))
  await mirror.refresh({
    fetchSlice: async () => undefined,
    fetchStableIds: async () => new Map(),
    fetchServices: async (refs) =>
      new Map(refs.flatMap((ref) => (answer === undefined ? [] : [[serviceRefKey(ref), answer]]))),
  })
  return mirror
}
const judge = async (when: AutomationWhen, answer: ServiceValueAnswer | undefined) =>
  evaluateWhenTree(when, await mirrorOf(when, answer), 0)

describe('a service-is leaf', () => {
  it('is stored as a ref and a comparison, and says that it names a service', () => {
    expect(AutomationWhenSchema.parse(leaf({ unit: '%' }))).toEqual(leaf({ unit: '%' }))
    expect(AutomationWhenSchema.safeParse({ ...leaf(), ref: { service: 'weather' } }).success).toBe(
      false,
    )
    expect(LEAF_SERVICE_REF_FIELD['service-is']).toBe('ref')
    expect(serviceLeavesOf({ kind: 'not', child: leaf() })).toEqual([leaf()])
  })

  it('compares what the service answered', async () => {
    expect((await judge(leaf(), said(70))).result).toBe('true')
    expect((await judge(leaf(), said(10))).result).toBe('false')
    expect((await judge(leaf({ operator: 'eq', value: false }), said(false))).result).toBe('true')
  })

  it.each(
    ServiceReasonSchema.options,
  )('%s is not known, and neither is its NOT', async (reason) => {
    for (const operator of ['gte', 'ne', 'eq'] as const) {
      const evaluation = await judge(leaf({ operator }), said(null, reason))
      expect(evaluation).toMatchObject({ result: 'unknown', unknown: true, observedFalse: false })
      const negated = await judge({ kind: 'not', child: leaf({ operator }) }, said(null, reason))
      expect(negated.result).toBe('unknown')
    }
  })

  it('says in the trace which value was not known, and why', async () => {
    const [removed] = (await judge(leaf(), said(null, 'item-removed'))).nodes
    expect(removed).toMatchObject({ kind: 'service-is', ref: RAIN, observed: null, expected: 60 })
    expect(removed?.reason).toBe(
      'weather rain.chance is not known: what it was read for was removed',
    )
    expect((await judge(leaf(), undefined)).nodes[0]?.reason).toContain('it was not read')
  })

  it('never compares a number whose unit was not converted', async () => {
    const typed = leaf({ value: { value: 60, unit: '%' } })
    expect((await judge(typed, said(70))).result).toBe('unknown')
  })

  it('two leaves on one value are one source, whatever order the arguments are in', () => {
    const args = { when: 'tomorrow', part: 'day' }
    const swapped = { part: 'day', when: 'tomorrow' }
    const when: AutomationWhen = {
      kind: 'all',
      children: [
        leaf({ ref: { ...RAIN, args } }),
        leaf({ ref: { ...RAIN, args: swapped } }),
        leaf(),
      ],
    }
    expect(collectWhenMirrorSources(when)).toHaveLength(2)
  })

  it('a hold counts, and stands still while the value is not known', async () => {
    const when = leaf({ for: { ms: 60_000, mode: 'held' } })
    expect(hasHoldLeaves(when)).toBe(true)
    const holds = new HoldTracker()
    const [low, high, gone] = await Promise.all(
      [said(10), said(70), said(null, 'expired')].map((answer) => mirrorOf(when, answer)),
    )
    if (low === undefined || high === undefined || gone === undefined) throw new Error('no mirror')
    expect(observeHoldLeaves(when, low, 0, holds)).toBeUndefined()
    expect(observeHoldLeaves(when, high, 1_000, holds)).toBe(60_000)
    observeHoldLeaves(when, gone, 31_000, holds)
    expect(evaluateWhenTree(when, gone, 100_000, { holds }).result).toBe('unknown')
    expect(observeHoldLeaves(when, high, 100_000, holds)).toBe(30_000)
    expect(evaluateWhenTree(when, high, 130_000, { holds }).result).toBe('true')
  })

  it('a device state is held while the service has not answered yet', async () => {
    const motion = { kind: 'device-is', deviceId: 3, cap: 'motion', fieldPath: 'detected' } as const
    const mirror = new ConditionMirror(
      collectWhenMirrorSources({
        kind: 'all',
        children: [{ ...motion, operator: 'eq', value: true }, leaf()],
      }),
    )
    let answer = (_: ReadonlyMap<string, ServiceValueAnswer>): void => undefined
    const filled = mirror.refresh({
      fetchSlice: async () => ({ detected: true }),
      fetchStableIds: async () => new Map(),
      fetchServices: () => new Promise((resolve) => (answer = resolve)),
    })
    await expect.poll(() => mirror.read(3, 'motion', 'detected')).toBe(true)
    answer(new Map([[serviceRefKey(RAIN), said(70)]]))
    expect(await filled).toEqual({ updated: 2, kept: 0 })
    expect(mirror.readService(RAIN)?.value).toBe(70)
  })

  it('a guard that cannot read it runs neither side', async () => {
    const reading = await evaluateStepCondition(leaf(), {
      fetchSlice: async () => undefined,
      fetchStableIds: async () => new Map(),
    })
    expect(reading.result).toBe('unknown')
    expect(reading.reason).toContain('weather rain.chance is not known')
  })
})
