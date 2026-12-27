/**
 * The `serviceValue` gate of a personal rule reads what its owner reads (planning#1662, D1301):
 * what it says is told to the owner alone, and only the owner changes who hears of it.
 */
import { type NcRuleClearableKey, type NcRulePatch, NcRulePatchSchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import type { NotificationCenter } from '../index.js'
import { assertServiceGateOwner } from '../service-value-guard.js'
import { NcTestEventInputSchema } from '../test-event.js'
import { makeNcRecords, ncTable, withNcFaults } from './support/nc-test-deps.js'
import {
  ANNA,
  Bell,
  COVE,
  HIGH,
  openTidesCenter,
  ROOT,
  ruleInput,
  T0,
  tides,
  type TidesCenterOptions,
  type World,
} from './support/tides-world.js'

const SKIP = { ...COVE, whenUnknown: 'skip' as const }
/** What the beach may say to Anna: her rule applies, it does not, nobody knows. */
const LEVELS: readonly (number | null)[] = [3, 1, null]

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

async function annasRule(
  world: World,
  over: Parameters<typeof ruleInput>[1] = {},
  log = makeLogRecorder(),
) {
  const stored = makeNcRecords()
  const opened = await open(world, { logger: log.logger, stored })
  const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput(SKIP, over) }, ANNA)
  return { ...opened, rule, log, stored }
}

describe('testing a rule', () => {
  const inject = (onlyRuleId: string) =>
    NcTestEventInputSchema.parse({
      trigger: 'object-event',
      deviceId: 101,
      classNames: ['person'],
      still: 'none',
      onlyRuleId,
    })

  /** Everything both testers answer, without the ids a run mints. */
  async function answersTo(caller: typeof ROOT, level: number | null, owner = ANNA) {
    const world = tides()
    world.level = level
    const log = makeLogRecorder()
    const { made, viewer } = await openTidesCenter(world, { logger: log.logger })
    const { rule } = await viewer['nc.createRule'](
      { rule: ruleInput(owner === ANNA ? SKIP : { ...HIGH, whenUnknown: 'skip' }) },
      owner,
    )
    const tested = await viewer['nc.testRule']({ ruleId: rule.id }, caller)
    const injected = await viewer['nc.injectTestEvent'](inject(rule.id), caller)
    await made.stop()
    const plain = JSON.stringify([tested, injected])
      .replaceAll(rule.id, 'rule')
      .replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id')
      .replaceAll(/\d{13}/g, 'time')
    return { tested, injected, plain }
  }

  it('an admin gets the same answer whatever the value of somebody else says', async () => {
    const [high, low, unknown] = await Promise.all(LEVELS.map((level) => answersTo(ROOT, level)))
    expect(high?.tested.outcomes).toMatchObject([{ matched: true }])
    expect(low?.plain).toBe(high?.plain)
    expect(unknown?.plain).toBe(high?.plain)
    expect(high?.plain).not.toMatch(/matchedOn[^}]*serviceValue/)
  })

  it('the owner is told what it says', async () => {
    const root = { userId: 'root', isAdmin: true }
    const [high, low] = await Promise.all([3, 1].map((level) => answersTo(root, level, root)))
    expect(high?.tested.outcomes).toMatchObject([{ matched: true }])
    expect(low?.tested.outcomes).toMatchObject([
      { matched: false, failedCondition: 'serviceValue' },
    ])
    expect(low?.injected.outcomes).toMatchObject([
      { matched: false, failedCondition: 'serviceValue' },
    ])
  })

  it('what the rule is doing now is told to its owner alone', async () => {
    const { viewer, rule } = await annasRule(tides())
    const ask = (caller: typeof ROOT) => viewer['nc.getRuleStatus']({ ruleId: rule.id }, caller)
    expect(await ask(ROOT)).toMatchObject({ kind: 'none', reason: expect.stringMatching(/owner/) })
    expect(await ask(ANNA)).not.toEqual(await ask(ROOT))
  })
})

describe('the log and the record of a personal rule', () => {
  const event = (trackId: string) =>
    makeTestObjectEvent({ deviceId: 101, className: 'person', timestamp: T0, trackId })

  it('a refused event is logged, and not what refused it', async () => {
    for (const level of [1, null]) {
      const world = tides()
      world.level = level
      const { made, rule, log } = await annasRule(world)
      log.entries.length = 0
      made.onObjectEventPersisted(event('a'))
      await made.runDrainTickForTest()
      await made.serviceValues.refresh()
      const said = JSON.stringify(log.entries)
      expect(said).toContain('a personal rule:withheld')
      expect(said).not.toContain(rule.id)
      expect(said).not.toContain(rule.name)
      expect(said).not.toMatch(/serviceValue|service value|service-value|tides|cove|expired/)
      await made.stop()
    }
  })

  it('a value nobody knows is not logged when the rule notifies anyway', async () => {
    const world = tides()
    world.level = null
    const log = makeLogRecorder()
    const { made, viewer } = await open(world, { logger: log.logger })
    await viewer['nc.createRule']({ rule: ruleInput(COVE) }, ANNA)
    made.onObjectEventPersisted(event('a'))
    await made.runDrainTickForTest()
    expect(JSON.stringify(log.entries)).not.toMatch(/tides|cove|expired|service value/)
  })

  it('a member dropped as its window closes is recorded without the condition, and not logged', async () => {
    const world = tides()
    const { made, rule, log, stored } = await annasRule(world, { groupingSec: 20 })
    made.onObjectEventPersisted(event('a'))
    await made.runDrainTickForTest()
    expect(made.groupedOpenWindows()).toHaveLength(1)
    world.level = 1
    await made.serviceValues.changed({ service: 'tides' })
    log.entries.length = 0
    world.now += 60_000
    await made.runDrainTickForTest()
    expect(made.groupedOpenWindows()).toHaveLength(0)
    const said = JSON.stringify(log.entries)
    expect(said).not.toContain('grouped member dropped')
    expect(said).not.toContain(rule.id)
    const records = JSON.stringify([...ncTable(stored, 'track-groups').values()])
    expect(records).toContain('failed-condition:withheld')
    expect(said + records).not.toContain('serviceValue')
  })
})

describe('changing somebody else’s rule while it waits on a service value', () => {
  it('when it fires, who hears of it, what it does and what silence does are the owner’s', async () => {
    const { provider, rule } = await annasRule(tides())
    const { rule: other } = await provider.createRule({ caller: ROOT, rule: ruleInput() })
    const update = (patch: NcRulePatch) =>
      provider.updateRule({ caller: ROOT, ruleId: rule.id, patch })
    const refused: NcRulePatch[] = [
      { targets: [{ targetId: 't2' }] },
      { targetUsers: ['root'] },
      { throttle: { cooldownSec: 0, scope: 'rule' } },
      { delivery: 'track-end' },
      { schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] } },
      { targetOverrides: { t1: { priority: 5 } } },
      { actions: { onTrigger: ['a1'] } },
      { replaces: { ruleIds: [other.id] } },
      { conditions: { classes: ['car'] } },
      { conditions: { classes: ['person'], devices: [101] } },
      { ownerUserId: 'root' },
      { conditions: { classes: ['person'], serviceValue: { ...SKIP, whenUnknown: 'notify' } } },
      { conditions: { classes: ['person'], serviceValue: { ...SKIP, value: 9 } } },
    ]
    for (const patch of refused) await expect(update(patch)).rejects.toThrow(/only the owner/)
    expect((await provider.listRules({})).rules).toContainEqual(rule)
  })

  it('every field of a rule is the owner’s, but for its name, its tags and whether it is on', async () => {
    const { provider, rule } = await annasRule(tides())
    // who may change a field is judged before what it says; a key added later is in the shape too
    const isRefused = (key: string): boolean => {
      const value = key === 'conditions' ? { classes: ['car'] } : 'something else'
      const patch = Object.fromEntries([[key, value]])
      try {
        assertServiceGateOwner({ existing: rule, patch, clear: [] }, ROOT.userId)
        return false
      } catch (err: unknown) {
        return String(err).includes('only the owner of this rule')
      }
    }
    const fields = [...Object.keys(NcRulePatchSchema.shape), 'aFieldOfTomorrow']
    expect(fields.filter((key) => !isRefused(key)).toSorted()).toEqual([
      'enabled',
      'name',
      'tagIds',
      'tags',
    ])
    expect((await provider.listRules({})).rules).toContainEqual(rule)
  })

  it('emptying a field it holds is a change, and one it does not hold is none', async () => {
    const { provider, viewer, rule } = await annasRule(tides())
    await viewer['nc.updateRule']({ ruleId: rule.id, patch: { template: { title: 'Hers' } } }, ANNA)
    const clear = (keys: NcRuleClearableKey[]) =>
      provider.updateRule({ caller: ROOT, ruleId: rule.id, patch: {}, clear: keys })
    await expect(clear(['template'])).rejects.toThrow(/only the owner/)
    const { rule: kept } = await clear(['schedule', 'confirm', 'groupIdleSec'])
    expect(kept.template).toMatchObject({ title: 'Hers' })
  })

  it('the whole rule sent back unchanged, or with another name and tags, is saved', async () => {
    const { provider, viewer, rule } = await annasRule(tides())
    const { rule: full } = await viewer['nc.updateRule'](
      {
        ruleId: rule.id,
        patch: {
          template: { title: 'Hers' },
          priority: 4,
          media: { image: 'none' },
          keepInFrontMin: 5,
          schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
        },
      },
      ANNA,
    )
    const { id: _id, createdBy: _by, createdAt: _at, updatedAt: _upd, ...whole } = full
    const sent = NcRulePatchSchema.parse(JSON.parse(JSON.stringify(whole)))
    const update = async (patch: NcRulePatch) =>
      (await provider.updateRule({ caller: ROOT, ruleId: rule.id, patch })).rule
    expect({ ...(await update(sent)), updatedAt: 0 }).toEqual({ ...full, updatedAt: 0 })
    // the opt-outs a stale editor sends are dropped, and refuse nothing
    const { disabledTargetIds } = await update({ ...sent, disabledTargetIds: ['t1'] })
    expect(disabledTargetIds).toEqual(full.disabledTargetIds)
    expect(
      await update({ ...sent, name: 'renamed', tags: ['garden'], enabled: false }),
    ).toMatchObject({
      name: 'renamed',
      enabled: false,
      priority: 4,
    })
  })

  it('the whole rule sent back, another name, and the gate removed are allowed', async () => {
    const { provider, rule } = await annasRule(tides())
    const update = async (patch: NcRulePatch) =>
      (await provider.updateRule({ caller: ROOT, ruleId: rule.id, patch })).rule
    const { targets, actions, conditions } = rule
    expect(await update({ name: 'renamed', targets, actions, conditions })).toMatchObject({
      name: 'renamed',
      ownerUserId: 'anna',
    })
    const freed = await update({
      targets: [{ targetId: 't2' }],
      conditions: { classes: ['person'], serviceValue: null },
    })
    expect(freed.conditions.serviceValue).toBeUndefined()
    expect(freed.targets.map(({ targetId }) => targetId)).toEqual(['t2'])
  })

  it('a rule given to somebody is judged as theirs', async () => {
    const { provider } = await open(tides())
    const { rule } = await provider.createRule({ caller: ROOT, rule: ruleInput() })
    await expect(
      provider.updateRule({
        caller: ROOT,
        ruleId: rule.id,
        patch: { ownerUserId: 'anna', conditions: { serviceValue: COVE } },
      }),
    ).rejects.toThrow(/only the owner/)
  })

  it('the owner changes all of it', async () => {
    const { viewer, rule } = await annasRule(tides())
    const { rule: changed } = await viewer['nc.updateRule'](
      {
        ruleId: rule.id,
        patch: { conditions: { classes: ['person'], serviceValue: { ...COVE, value: 9 } } },
      },
      ANNA,
    )
    expect(changed.conditions.serviceValue).toMatchObject({ value: 9, whenUnknown: 'skip' })
  })
})

describe('a gate is known as soon as it can be', () => {
  const verdictOf = (made: NotificationCenter) => made.serviceValues.gateOf(HIGH, undefined).verdict

  it('at the start, before the rest of the past is read', async () => {
    const stored = makeNcRecords()
    const first = await open(tides(), { stored })
    await first.provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    await first.made.stop()
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const slowPast = withNcFaults(stored, {
      aroundQuery: async (kind, read) => {
        if (kind === 'outbox') await held
        return read()
      },
    })
    const { made } = await open(tides(), { stored: slowPast })
    await expect.poll(() => verdictOf(made)).toBe(true)
    release()
  })

  it('a start does not wait for a service that is slow', async () => {
    const stored = makeNcRecords()
    const first = await open(tides(), { stored })
    await first.provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    await first.made.stop()
    const world = tides()
    const slow: World = {
      ...world,
      door: { ...world.door, read: () => new Promise(() => undefined) },
    }
    const { made } = await open(slow, { stored })
    expect(verdictOf(made)).toBeNull()
  })

  it('when the services answer after it started', async () => {
    const stored = makeNcRecords()
    const first = await open(tides(), { stored })
    await first.provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    await first.made.stop()
    const world = tides()
    world.down = true
    const servicesReady = new Bell<[]>()
    const { made } = await open(world, { stored, servicesReady })
    await made.whenHydrated()
    expect(verdictOf(made)).toBeNull()
    world.down = false
    servicesReady.ring()
    await expect.poll(() => verdictOf(made)).toBe(true)
  })

  it('a centre that is stopped asks for nothing, whatever the services say', async () => {
    const world = tides()
    const serviceChanged = new Bell<[data: unknown]>()
    const servicesReady = new Bell<[]>()
    const { made, provider } = await open(world, { serviceChanged, servicesReady })
    await provider.createRule({ caller: ROOT, rule: ruleInput(HIGH) })
    const settled = () => new Promise<void>((resolve) => setImmediate(resolve))
    const readsAfter = async (ring: () => void): Promise<number> => {
      const before = world.reads.length
      ring()
      await settled()
      return world.reads.length - before
    }
    const changed = () => serviceChanged.ring({ service: 'tides', item: 'harbour' })
    expect(await readsAfter(changed)).toBe(1)
    world.level = null
    expect(await readsAfter(changed)).toBe(1)
    expect(await readsAfter(() => servicesReady.ring())).toBe(1)
    await made.stop()
    expect(await readsAfter(changed)).toBe(0)
    expect(await readsAfter(() => servicesReady.ring())).toBe(0)
  })

  it('when a rule is turned on, by the switch or by a patch', async () => {
    for (const turnOn of ['switch', 'patch'] as const) {
      const { made, provider } = await open(tides())
      const { rule } = await provider.createRule({
        caller: ROOT,
        rule: ruleInput(HIGH, { enabled: false }),
      })
      made.serviceValues.setWatched([])
      expect(verdictOf(made)).toBeNull()
      const target = { caller: ROOT, ruleId: rule.id }
      if (turnOn === 'switch') await provider.setRuleEnabled({ ...target, enabled: true })
      else await provider.updateRule({ ...target, patch: { enabled: true } })
      expect(verdictOf(made)).toBe(true)
      await made.stop()
    }
  })
})
