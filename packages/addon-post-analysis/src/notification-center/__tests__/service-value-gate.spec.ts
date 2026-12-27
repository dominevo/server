/**
 * The `serviceValue` gate end to end (planning#1662, D1301): a rule that applies only while a
 * service says so, read as its owner, and that says itself what "not known" does.
 */
import {
  type NcRule,
  type NcRuleInput,
  type NcServiceValueCondition,
  type NcTestResult,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NotificationCenter } from '../index.js'
import { evaluateRule, type NcRuleSubject } from '../rule-engine.js'
import { planRuleTest } from '../rule-test-plan.js'
import { readDwellGate } from '../sensor-dwell-gate.js'
import type { NcServicesDoor } from '../services-door.js'
import { NcServiceValueCache } from '../service-value-cache.js'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import { makeNcRecords } from './support/nc-test-deps.js'
import {
  HIGH,
  HOUR_MS,
  LEVEL,
  openTidesCenter,
  ROOT,
  ruleInput,
  T0,
  tides,
  type TidesCenterOptions,
  type World,
} from './support/tides-world.js'

function subject(): NcRuleSubject {
  return {
    kind: 'object-event',
    recordId: 'ev-1',
    deviceId: 101,
    timestamp: T0,
    classNames: ['person'],
    zones: [],
  }
}

function cacheOver(world: World, services: NcServicesDoor | undefined = world.door) {
  return new NcServiceValueCache({
    logger: makeSilentLogger(),
    now: () => world.now,
    ...(services === undefined ? {} : { services }),
  })
}

function judge(rule: NcRuleInput, cache: NcServiceValueCache) {
  return evaluateRule(rule, subject(), undefined, undefined, undefined, {
    services: (condition, owner) => cache.gateOf(condition, owner),
  })
}

const REFUSED = { matched: false, failedCondition: 'serviceValue' }

describe('the serviceValue gate', () => {
  it('a value that is known decides, whatever the choice says', async () => {
    const world = tides()
    const cache = cacheOver(world)
    await cache.prime({ ownerUserId: undefined, ref: LEVEL })
    for (const whenUnknown of ['notify', 'skip'] as const) {
      expect(judge(ruleInput({ ...HIGH, whenUnknown }), cache).matched).toBe(true)
      expect(judge(ruleInput({ ...HIGH, value: 9, whenUnknown }), cache)).toEqual(REFUSED)
    }
  })

  it('a value that is not known does what the rule says, and notifies when it says nothing', async () => {
    const world = tides()
    world.level = null
    const cache = cacheOver(world)
    await cache.prime({ ownerUserId: undefined, ref: LEVEL })
    expect(judge(ruleInput(HIGH), cache).matched).toBe(true)
    expect(judge(ruleInput({ ...HIGH, whenUnknown: 'notify' }), cache).matched).toBe(true)
    expect(judge(ruleInput({ ...HIGH, whenUnknown: 'skip' }), cache)).toEqual(REFUSED)
    // never read, and no reader at all, are the same "not known"
    expect(evaluateRule(ruleInput(HIGH), subject()).matched).toBe(true)
    expect(evaluateRule(ruleInput({ ...HIGH, whenUnknown: 'skip' }), subject())).toEqual(REFUSED)
  })

  it('is read as the owner of the rule: the same value for two people is two answers', async () => {
    const world = tides()
    const cache = cacheOver(world)
    const cove = { ...HIGH, ref: { ...LEVEL, item: 'cove' }, whenUnknown: 'skip' as const }
    cache.setWatched([
      { ownerUserId: 'anna', ref: cove.ref },
      { ownerUserId: 'bruno', ref: cove.ref },
      { ownerUserId: undefined, ref: cove.ref },
    ])
    await cache.refresh()
    expect(judge(ruleInput(cove, { ownerUserId: 'anna' }), cache).matched).toBe(true)
    expect(judge(ruleInput(cove, { ownerUserId: 'bruno' }), cache)).toEqual(REFUSED)
    expect(judge(ruleInput(cove), cache)).toEqual(REFUSED)
  })

  it('an event reads memory: it is asked again when due, or when the service says so', async () => {
    const world = tides()
    const cache = cacheOver(world)
    cache.setWatched([{ ownerUserId: undefined, ref: LEVEL }])
    await cache.refresh()
    judge(ruleInput(HIGH), cache)
    await cache.refresh()
    expect(world.reads).toHaveLength(1)

    world.level = 1
    await cache.changed({ service: 'moon' })
    expect(judge(ruleInput(HIGH), cache).matched).toBe(true)
    await cache.changed({ service: 'tides', item: 'harbour' })
    expect(judge(ruleInput(HIGH), cache)).toEqual(REFUSED)
  })

  it('a service that comes and goes, or keeps changing, has one read out at a time', async () => {
    const world = tides()
    let reads = 0
    let open = (): void => undefined
    const gate = new Promise<void>((resolve) => (open = resolve))
    const cache = cacheOver(world, {
      ...world.door,
      read: async (owner, refs) => {
        reads += 1
        await gate
        return world.door.read(owner, refs)
      },
    })
    cache.setWatched([{ ownerUserId: undefined, ref: LEVEL }])
    const asked = Array.from({ length: 5 }, () => [
      cache.askUnknown(),
      cache.changed({ service: 'tides', item: null }),
    ]).flat()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(reads).toBe(1)
    open()
    await Promise.all(asked)
    expect(reads).toBe(2)
    expect(judge(ruleInput({ ...HIGH, whenUnknown: 'skip' }), cache).matched).toBe(true)
  })

  it('a failed read keeps the last answer for a while, and then it is not known', async () => {
    const world = tides()
    world.level = 1
    const cache = cacheOver(world)
    cache.setWatched([{ ownerUserId: undefined, ref: LEVEL }])
    await cache.refresh()
    world.down = true
    world.now += 15 * 60_000
    await cache.refresh()
    expect(judge(ruleInput(HIGH), cache)).toEqual(REFUSED)
    world.now += HOUR_MS
    await cache.refresh()
    expect(judge(ruleInput(HIGH), cache).matched).toBe(true)
  })

  it('a dwell notice waits on the same gate', async () => {
    const world = tides()
    const cache = cacheOver(world)
    const ask = (serviceValue: NcServiceValueCondition) =>
      readDwellGate(stored(ruleInput(serviceValue)), {
        logger: makeSilentLogger(),
        now: () => T0,
        stateLookup: () => () => undefined,
        serviceGate: (condition, owner) => cache.gateOf(condition, owner),
      })
    expect(await ask({ ...HIGH, whenUnknown: 'skip' })).toBeNull()
    expect(await ask(HIGH)).toBe(true)
    await cache.prime({ ownerUserId: undefined, ref: LEVEL })
    expect(await ask({ ...HIGH, value: 9 })).toBe(false)
  })
})

function stored(input: NcRuleInput): NcRule {
  return {
    ...input,
    id: 'r1',
    createdBy: 'root',
    createdAt: 0,
    updatedAt: 0,
    disabledTargetIds: [],
  }
}

describe('the rule test says what was not known, and what the choice did', () => {
  const noteFor = (serviceValue: NcServiceValueCondition, reading?: null) =>
    planRuleTest({
      rule: stored(ruleInput(serviceValue)),
      now: T0,
      fallbackDeviceId: 101,
      ...(reading === undefined ? {} : { serviceReading: reading }),
    }).notes.find(({ conditionId }) => conditionId === 'serviceValue')?.note

  it('in words', () => {
    expect(noteFor(HIGH)).toMatch(
      /not known now \(read-failed\)\. This rule is set to notify anyway/,
    )
    expect(noteFor({ ...HIGH, whenUnknown: 'skip' })).toMatch(/not known now .* set not to notify/)
    expect(noteFor(HIGH, null)).toMatch(/only the owner/)
  })
})

describe('saving and testing a rule with the gate', () => {
  let center: NotificationCenter | null = null
  afterEach(async () => {
    await center?.stop()
    center = null
  })

  async function open(world: World, options: TidesCenterOptions = {}) {
    const opened = await openTidesCenter(world, options)
    center = opened.made
    return opened
  }

  it('the choice is written in the rule, and the value is known from the first event', async () => {
    const world = tides()
    const { made, provider } = await open(world)
    const { rule } = await provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    expect(rule.conditions.serviceValue).toEqual({ ...HIGH, whenUnknown: 'notify' })
    expect(made.serviceValues.gateOf(HIGH, undefined).verdict).toBe(true)
  })

  it('a partial patch never loses the gate nor its choice; null removes it', async () => {
    const { provider } = await open(tides())
    const gate = { ...HIGH, whenUnknown: 'skip' as const }
    const { rule } = await provider.createRule({ caller: ROOT, rule: ruleInput(gate) })
    const patch = async (value: Parameters<typeof provider.updateRule>[0]['patch']) =>
      (await provider.updateRule({ caller: ROOT, ruleId: rule.id, patch: value })).rule.conditions

    expect((await patch({ name: 'renamed' })).serviceValue).toEqual(gate)
    // an editor that does not know the gate sends the other conditions, whole
    expect(await patch({ conditions: { classes: ['animal'] } })).toEqual({
      classes: ['animal'],
      serviceValue: gate,
    })
    // one that does not know the choice sends the gate without it
    expect(
      (await patch({ conditions: { serviceValue: { ...HIGH, value: 5 } } })).serviceValue,
    ).toEqual({ ...gate, value: 5 })
    expect(await patch({ conditions: { classes: ['animal'], serviceValue: null } })).toEqual({
      classes: ['animal'],
    })
  })

  it('what the hub knows to be wrong is refused, by name', async () => {
    const { provider } = await open(tides())
    const create = (serviceValue: NcServiceValueCondition) =>
      provider.createRule({ caller: ROOT, rule: ruleInput(serviceValue) })
    await expect(create({ ...HIGH, value: 'high' })).rejects.toThrow(/"Level" is a number/)
    await expect(create({ ...HIGH, ref: { ...LEVEL, item: 'cove' } })).rejects.toThrow(/not there/)
    expect((await provider.listRules({})).rules).toEqual([])
  })

  it('a service that cannot be asked is no reason to refuse', async () => {
    const world = tides()
    const { provider } = await open({
      ...world,
      door: { ...world.door, describe: () => Promise.reject(new Error('starting')) },
    })
    const { rule } = await provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    expect(rule.conditions.serviceValue?.ref).toEqual(LEVEL)
  })

  it('a person’s rule reads their own item, and nobody else sets it', async () => {
    const { provider, viewer } = await open(tides())
    const cove = { ...HIGH, ref: { ...LEVEL, item: 'cove' } }
    const anna = { userId: 'anna', isAdmin: false }
    const { rule } = await viewer['nc.createRule']({ rule: ruleInput(cove) }, anna)
    expect(rule.ownerUserId).toBe('anna')
    await expect(
      viewer['nc.createRule']({ rule: ruleInput(cove) }, { userId: 'bruno', isAdmin: false }),
    ).rejects.toThrow(/cannot see it/)
    await expect(
      provider.updateRule({
        caller: ROOT,
        ruleId: rule.id,
        patch: { conditions: { serviceValue: { ...cove, value: 7 } } },
      }),
    ).rejects.toThrow(/only the owner/)
    // what does not touch the gate stays theirs to do
    const { rule: renamed } = await provider.updateRule({
      caller: ROOT,
      ruleId: rule.id,
      patch: { name: 'renamed', conditions: rule.conditions },
    })
    expect(renamed.name).toBe('renamed')
  })

  it('is named to whoever asks what waits on that service', async () => {
    const { provider } = await open(tides())
    const { rule } = await provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    await provider.createRule({ caller: ROOT, rule: ruleInput() })
    const mentions = (service: string, callerAddonId?: string) =>
      Reflect.apply(provider.listServiceMentions, provider, [
        { service, ...(callerAddonId === undefined ? {} : { callerAddonId }) },
      ])
    expect(await mentions('tides', 'services')).toEqual({
      mentions: [{ kind: 'notification-rule', id: rule.id, name: rule.name, item: 'harbour' }],
      unread: [],
    })
    expect((await mentions('moon', 'services')).mentions).toEqual([])
    // a session has no stamp, and any other add-on its own
    for (const caller of [undefined, 'some-addon']) {
      await expect(mentions('tides', caller)).rejects.toThrow(/only the services door/)
    }
  })

  it('a rule that cannot be read is not passed off as one that names nothing', async () => {
    const stored = makeNcRecords()
    stored.seed('rules', { id: 'broken', data: { junk: 1 } })
    const { provider } = await open(tides(), { stored })
    const input = { service: 'tides', callerAddonId: 'services' }
    expect(await Reflect.apply(provider.listServiceMentions, provider, [input])).toEqual({
      mentions: [],
      unread: ['notification-rule'],
    })
  })

  it('the dry run says it on every row', async () => {
    const world = tides()
    world.level = null
    const event = makeTestObjectEvent({ className: 'person', timestamp: T0 - 1000 })
    const { provider } = await open(world, { events: [event] })
    const run = async (serviceValue: NcServiceValueCondition): Promise<NcTestResult | undefined> =>
      (await provider.testRule({ rule: ruleInput(serviceValue), lookbackMinutes: 60 })).results[0]
    expect(await run(HIGH)).toMatchObject({
      wouldFire: true,
      serviceValue: { verdict: null, reason: 'expired', whenUnknown: 'notify', passes: true },
    })
    expect(await run({ ...HIGH, whenUnknown: 'skip' })).toMatchObject({
      wouldFire: false,
      failedCondition: 'serviceValue',
      serviceValue: { verdict: null, whenUnknown: 'skip', passes: false },
    })
  })
})
