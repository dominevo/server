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

function target(id: string, ownerUserId: string): NotificationTargetRef {
  return { id, name: id, kind: 'app', addonId: 'x', enabled: true, ownerUserId }
}

async function doorWorld() {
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
      targets: [target('t-ann', 'ann'), target('t-bob', 'bob')],
      unreadable: [],
    }),
    users: async () => [
      { id: 'ann', name: 'Ann', isAdmin: false },
      { id: 'bob', name: 'Bob', isAdmin: false },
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
