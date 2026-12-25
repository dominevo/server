/**
 * A person's reminder rule from the door to the stored row: what the Calendar app sends, through
 * the real `app-rules` service, into the real calendars provider on a real store (planning#1504).
 */
import {
  CALENDARS_VIEW_FEATURE,
  defaultCalendarNotifications,
  type AppRule,
  type CapCaller,
  type NotificationTargetRef,
  type RuleChangeResult,
  type SourceRule,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createAppRulesProvider } from '../../app-rules/app-rules-service.js'
import { createCalendarRuleSource } from '../calendar-rule-source.js'
import { digestWorld } from './support/digest-world.js'

const ANN: CapCaller = { userId: 'ann', isAdmin: false, features: [CALENDARS_VIEW_FEATURE] }
const BOB: CapCaller = { userId: 'bob', isAdmin: false, features: [CALENDARS_VIEW_FEATURE] }

const ROOT: CapCaller = { userId: 'root', isAdmin: true }

function target(id: string, ownerUserId?: string): NotificationTargetRef {
  return {
    id,
    name: id,
    kind: 'app',
    addonId: 'x',
    enabled: true,
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
  }
}

/** `t-hall` belongs to nobody: only an administrator may choose it for a person. */
const TARGETS = [target('t-ann', 'ann'), target('t-bob', 'bob'), target('t-hall')]

async function doorWorld(
  targets: readonly NotificationTargetRef[] = TARGETS,
  allTargetsRead = true,
) {
  const w = await digestWorld()
  const provider = createCalendarRuleSource({
    reminders: w.reminders,
    digests: w.store,
    calendars: async () => [],
    logger: w.logger,
    now: () => w.now,
    newId: () => 'new',
    onRemindersChanged: () => undefined,
  })
  const door = createAppRulesProvider({
    logger: w.logger,
    sources: async () => [{ addonId: 'calendars', provider }],
    targets: async () => ({
      targets: [...targets],
      unreadable: allTargetsRead ? [] : [{ addonId: 'y', error: 'down' }],
      silent: allTargetsRead ? [] : ['y'],
    }),
    users: async () => [
      { id: 'ann', name: 'Ann', isAdmin: false },
      { id: 'bob', name: 'Bob', isAdmin: false },
      { id: 'root', name: 'Root', isAdmin: true },
    ],
    whoSeesDevice: async () => [],
  })
  const mine = async (caller: CapCaller): Promise<AppRule> => {
    const { rules } = await door.list({ addonId: 'calendars', mine: true, caller })
    const rule = rules.find((entry) => entry.kindId === 'reminders')
    if (rule === undefined) throw new Error('no reminder rule')
    return rule
  }
  const change = (
    caller: CapCaller,
    rule: SourceRule | AppRule,
    config: Record<string, unknown>,
    enabled = rule.enabled,
    ownerUserId?: string,
  ): Promise<RuleChangeResult> =>
    door.save({
      addonId: 'calendars',
      kindId: 'reminders',
      id: rule.id,
      ifRev: rule.rev,
      name: rule.name,
      enabled,
      config,
      caller,
      ...(ownerUserId !== undefined ? { ownerUserId } : {}),
    })
  return { w, door, mine, change }
}

function saved(result: RuleChangeResult): SourceRule {
  if (result.status !== 'saved') throw new Error(`not saved: ${JSON.stringify(result)}`)
  return result.rule
}
const HOME = { enabled: true, reminders: [{ minutesBefore: 30 }] }

describe('the Calendar app through the door', () => {
  it('a person who never saved has a rule to change, and each change keeps the rest', async () => {
    const { w, mine, change } = await doorWorld()
    const first = await mine(ANN)
    expect(first).toMatchObject({ rev: 0, enabled: true })
    const followed = saved(await change(ANN, first, { followed: { 'g:home': HOME } }))
    const muted = saved(await change(ANN, followed, { mute: { untilMs: null } }))
    const off = saved(await change(ANN, muted, {}, false))
    expect(await w.reminders.load('ann')).toEqual({
      ...defaultCalendarNotifications(),
      followed: { 'g:home': HOME },
      mute: { untilMs: null },
      remindersEnabled: false,
    })
    // `null` ends the mute, and the answer still carries every setting the app reads.
    const back = saved(await change(ANN, off, { mute: null }))
    expect(back.config).toMatchObject({ mute: null, followed: { 'g:home': HOME } })
    expect((await w.reminders.load('ann')).mute).toBeNull()
  })

  it('a change built on an old rule is answered with the newer one, and can be made again on it', async () => {
    const { w, mine, change } = await doorWorld()
    const old = await mine(ANN)
    saved(await change(ANN, old, { followed: { 'g:home': HOME } }))
    const late = await change(ANN, old, { mute: { untilMs: null } })
    if (late.status !== 'conflict') throw new Error(`expected a conflict: ${late.status}`)
    expect(late.rule.config).toMatchObject({ followed: { 'g:home': HOME }, mute: null })
    saved(await change(ANN, late.rule, { mute: { untilMs: null } }))
    expect(await w.reminders.load('ann')).toMatchObject({
      followed: { 'g:home': HOME },
      mute: { untilMs: null },
    })
  })

  it("a person chooses only their own devices and cannot reach another person's rule", async () => {
    const { w, door, mine, change } = await doorWorld()
    const offered = await door.listSources({ caller: ANN })
    expect(offered.targetOptions?.map((option) => option.id)).toEqual(['t-ann'])
    const rule = await mine(ANN)
    expect((await change(ANN, rule, { destinationIds: ['t-bob'] })).status).not.toBe('saved')
    const chosen = saved(await change(ANN, rule, { destinationIds: ['t-ann'] }))
    expect((await change(BOB, chosen, { destinationIds: [] })).status).toBe('not-found')
    expect((await w.reminders.load('ann')).destinationIds).toEqual(['t-ann'])
    expect((await mine(BOB)).config).toMatchObject({ destinationIds: [] })
  })

  it('a stored rule that cannot be read is said to be missing from the list, never a person without one', async () => {
    const { w, door, mine, change } = await doorWorld()
    const rule = saved(await change(ANN, await mine(ANN), { followed: { 'g:home': HOME } }))
    await w.corrupt('notify-user', 'ann')
    const { rules, sources } = await door.list({ addonId: 'calendars', mine: true, caller: ANN })
    expect(rules).toEqual([])
    expect(sources).toEqual([{ addonId: 'calendars', status: 'partial', skipped: 1 }])
    expect(await change(ANN, rule, {})).toMatchObject({ code: 'rule-unreadable' })
  })
})

describe('where the reminders of a person may go', () => {
  it('a person may not choose a device that belongs to nobody, an administrator is offered every one', async () => {
    const { w, door, mine, change } = await doorWorld()
    const offered = async (caller: CapCaller, ownerUserId?: string) => {
      const input = ownerUserId === undefined ? { caller } : { caller, ownerUserId }
      return (await door.listSources(input)).targetOptions?.map((option) => option.id)
    }
    expect(await offered(ANN)).toEqual(['t-ann'])
    expect(await offered(ROOT)).toEqual(['t-ann', 't-bob', 't-hall'])
    expect(await offered(ROOT, 'ann')).toEqual(['t-ann', 't-hall'])
    const refused = await change(ANN, await mine(ANN), { destinationIds: ['t-hall'] })
    expect(refused).toMatchObject({ status: 'refused', code: 'target-not-allowed' })
    expect((await w.reminders.load('ann')).destinationIds).toEqual([])
  })

  it('a device of nobody an administrator chose for a person stays while she changes the rest; let go, it is not hers to choose again', async () => {
    const { mine, change } = await doorWorld()
    saved(await change(ROOT, await mine(ANN), { destinationIds: ['t-hall'] }, true, 'ann'))
    const both = saved(await change(ANN, await mine(ANN), { destinationIds: ['t-hall', 't-ann'] }))
    expect(both.targets).toEqual({ kind: 'ids', ids: ['t-hall', 't-ann'] })
    const own = saved(await change(ANN, both, { destinationIds: ['t-ann'] }))
    expect(await change(ANN, own, { destinationIds: ['t-hall'] })).toMatchObject({
      status: 'refused',
      code: 'target-not-allowed',
    })
  })

  it('an option says whether its device is switched on, and one that is switched off stays in the list', async () => {
    const off = { ...target('t-hall'), enabled: false }
    const { door } = await doorWorld([target('t-ann', 'ann'), target('t-bob', 'bob'), off])
    const { targetOptions } = await door.listSources({ caller: ROOT })
    expect(targetOptions?.map((option) => [option.id, option.enabled])).toEqual([
      ['t-ann', true],
      ['t-bob', true],
      ['t-hall', false],
    ])
  })

  it('a device of nobody that was chosen for a person is named in their own rule, and no other is offered', async () => {
    const hall = { ...target('t-hall'), name: 'Hall tablet', enabled: false }
    const { door, mine, change } = await doorWorld([
      target('t-ann', 'ann'),
      hall,
      target('t-lobby'),
    ])
    saved(await change(ROOT, await mine(ANN), { destinationIds: ['t-hall'] }, true, 'ann'))
    const given = await mine(ANN)
    const known = { id: 't-hall', label: 'Hall tablet', enabled: false }
    expect(given.knownTargets).toEqual([known])
    const offered = (await door.listSources({ caller: ANN })).targetOptions
    expect(offered?.map((option) => option.id)).toEqual(['t-ann'])
    const own = { id: 't-ann', label: 't-ann', enabled: true }
    // It stays named when she changes the rest, and is gone from the rule once she lets it go.
    const both = await change(ANN, given, { destinationIds: ['t-hall', 't-ann'] })
    expect(both).toMatchObject({ status: 'saved', rule: { knownTargets: [known, own] } })
    const alone = await change(ANN, saved(both), { destinationIds: ['t-ann'] })
    expect(alone).toMatchObject({ status: 'saved', rule: { knownTargets: [own] } })
  })

  it("an administrator cannot give a person somebody else's own device: a reminder would not use it", async () => {
    const { mine, change } = await doorWorld()
    const given = await change(ROOT, await mine(ANN), { destinationIds: ['t-bob'] }, true, 'ann')
    expect(given).toMatchObject({ status: 'refused', code: 'target-not-allowed' })
    // For a person who is an administrator any device may be chosen.
    const own = saved(await change(ROOT, await mine(ROOT), { destinationIds: ['t-bob'] }))
    expect(own.targets).toEqual({ kind: 'ids', ids: ['t-bob'] })
  })

  it('while the devices could not all be read the answer says so, and one that cannot be checked is not called forbidden', async () => {
    const { w, door, mine, change } = await doorWorld([target('t-ann', 'ann')], false)
    await w.reminders.save(
      'ann',
      { ...defaultCalendarNotifications(), destinationIds: ['t-away', 't-ann'] },
      1,
    )
    const offered = (await door.listSources({ caller: ANN })).targetOptions
    expect(offered?.map((option) => option.id)).toEqual(['t-ann'])
    const rule = await mine(ANN)
    expect(await change(ANN, rule, { destinationIds: ['t-away', 't-other'] })).toMatchObject({
      status: 'refused',
      code: 'targets-unreadable',
    })
    // What she already chose can still be kept, and taken away.
    const fewer = saved(await change(ANN, rule, { destinationIds: ['t-away'] }))
    expect(fewer.targets).toEqual({ kind: 'ids', ids: ['t-away'] })
  })
})
