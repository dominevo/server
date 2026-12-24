/** The calendars' rules behind the common rules capability (planning#1504). */
import {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  defaultCalendarNotifications,
  type RuleChangeResult,
  type SourceRule,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createCalendarRuleSource, remindersRuleId } from '../calendar-rule-source.js'
import { CONFIG, digestWorld, W0, type DigestWorld } from './support/digest-world.js'

async function sourceWorld() {
  const w = await digestWorld()
  let ids = 0
  let synced = 0
  const source = createCalendarRuleSource({
    reminders: w.reminders,
    digests: w.store,
    calendars: async () => [{ id: 'src:work', name: 'Work' }],
    logger: w.logger,
    now: () => w.now,
    newId: () => `new${String(++ids)}`,
    onRemindersChanged: () => {
      synced += 1
    },
  })
  return { w, source, synced: () => synced }
}

function ruleOf(result: RuleChangeResult): SourceRule {
  if (result.status !== 'saved') throw new Error(`not saved: ${JSON.stringify(result)}`)
  return result.rule
}

const DIGEST = { kindId: 'digest', ownerUserId: 'ann', name: 'Morning', enabled: true } as const

async function annDigest(w: DigestWorld) {
  return (await w.store.list()).rules
}

describe('digests', () => {
  it('a new one is stored with its owner, listed, and keeps a setting this version does not know', async () => {
    const { source } = await sourceWorld()
    const saved = ruleOf(await source.saveRule({ ...DIGEST, config: { ...CONFIG, later: 'x' } }))
    expect(saved).toMatchObject({ id: 'new1', ownerUserId: 'ann', rev: 1, targetIds: ['phone'] })
    expect(saved.config).toMatchObject({ later: 'x' })
    expect(saved.summary).toBe('07:00 · 7 days ahead · every calendar')
    const listed = await source.listRules({ kindId: 'digest', ownerUserId: 'ann' })
    expect(listed.map((r) => r.id)).toEqual(['new1'])
    expect(await source.listRules({ kindId: 'digest', ownerUserId: 'bob' })).toEqual([])
  })

  it('an edit from an old copy is a conflict and changes nothing', async () => {
    const { w, source } = await sourceWorld()
    await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
    ruleOf(
      await source.saveRule({ ...DIGEST, id: 'new1', ifRev: 1, name: 'A', config: { ...CONFIG } }),
    )
    const late = await source.saveRule({
      ...DIGEST,
      id: 'new1',
      ifRev: 1,
      name: 'B',
      config: { ...CONFIG },
    })
    expect(late).toMatchObject({ status: 'conflict', rule: { name: 'A', rev: 2 } })
    expect((await annDigest(w))[0]?.name).toBe('A')
  })

  it("another person's digest is not found, and stays as it is", async () => {
    const { w, source } = await sourceWorld()
    await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
    const theirs = await source.saveRule({
      ...DIGEST,
      ownerUserId: 'bob',
      id: 'new1',
      name: 'Taken',
      config: { ...CONFIG },
    })
    expect(theirs).toEqual({ status: 'not-found' })
    expect((await annDigest(w))[0]).toMatchObject({ name: 'Morning', ownerUserId: 'ann', rev: 1 })
  })

  it('an edit keeps what the producer noted', async () => {
    const { w, source } = await sourceWorld()
    await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
    await w.store.update('new1', (r) => ({ ...r, generatedAt: W0 }))
    await source.saveRule({ ...DIGEST, id: 'new1', name: 'B', config: { ...CONFIG } })
    expect((await annDigest(w))[0]).toMatchObject({ name: 'B', generatedAt: W0 })
  })

  it('refuses settings it cannot use, and names the field', async () => {
    const { w, source } = await sourceWorld()
    const noTarget = await source.saveRule({ ...DIGEST, config: { ...CONFIG, targetIds: [] } })
    expect(noTarget).toMatchObject({ status: 'invalid', issues: [{ path: 'targetIds' }] })
    const noName = await source.saveRule({ ...DIGEST, name: '  ', config: { ...CONFIG } })
    expect(noName).toMatchObject({ status: 'invalid', issues: [{ path: 'name' }] })
    const seasonal = { ...CONFIG.schedule, modes: { season: 'summer' as const } }
    const modes = await source.saveRule({ ...DIGEST, config: { ...CONFIG, schedule: seasonal } })
    expect(modes.status).toBe('invalid')
    expect(await annDigest(w)).toEqual([])
  })

  it('on, off and delete', async () => {
    const { w, source } = await sourceWorld()
    await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
    expect(ruleOf(await source.setRuleEnabled({ id: 'new1', enabled: false }))).toMatchObject({
      enabled: false,
      rev: 2,
    })
    expect(await source.deleteRule({ id: 'new1' })).toEqual({ status: 'done' })
    expect(await source.deleteRule({ id: 'new1' })).toEqual({ status: 'not-found' })
    expect(await annDigest(w)).toEqual([])
  })
})

describe("a person's reminders", () => {
  it('a person who never saved has the defaults at rev 0; nobody else is invented', async () => {
    const { source } = await sourceWorld()
    const [mine] = await source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })
    const { remindersEnabled, ...config } = defaultCalendarNotifications()
    expect(mine).toMatchObject({ id: 'reminders:ann', rev: 0, enabled: remindersEnabled })
    expect(mine?.config).toEqual(config)
    expect(await source.listRules({ kindId: 'reminders' })).toEqual([])
  })

  it('what was stored before is listed as it is, and a save stores the same row', async () => {
    const { w, source, synced } = await sourceWorld()
    const stored = {
      ...defaultCalendarNotifications(),
      remindersEnabled: true,
      followed: { 'src:work': { enabled: true, reminders: [{ minutesBefore: 10 }] } },
      destinationIds: ['phone'],
    }
    await w.reminders.save('ann', stored, 50)
    const [mine] = await source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })
    expect(mine).toMatchObject({ enabled: true, rev: 50, targetIds: ['phone'] })
    const saved = ruleOf(
      await source.saveRule({
        kindId: 'reminders',
        id: remindersRuleId('ann'),
        ifRev: 50,
        ownerUserId: 'ann',
        name: 'ignored',
        enabled: true,
        config: { ...mine?.config, destinationIds: ['chat'] },
      }),
    )
    expect(saved.targetIds).toEqual(['chat'])
    expect(await w.reminders.load('ann')).toEqual({ ...stored, destinationIds: ['chat'] })
    expect(synced()).toBe(1)
  })

  it('two changes in the same millisecond have two revisions, and an old copy is a conflict', async () => {
    const { w, source } = await sourceWorld()
    const save = (ifRev: number, destinationIds: string[]) =>
      source.saveRule({
        kindId: 'reminders',
        id: remindersRuleId('ann'),
        ifRev,
        ownerUserId: 'ann',
        name: 'x',
        enabled: true,
        config: { destinationIds },
      })
    const first = ruleOf(await save(0, ['phone']))
    const second = ruleOf(await save(first.rev, ['chat']))
    expect(second.rev).toBeGreaterThan(first.rev)
    expect((await save(first.rev, ['phone'])).status).toBe('conflict')
    expect((await w.reminders.load('ann')).destinationIds).toEqual(['chat'])
  })

  it('a person follows a bounded number of calendars, and one too many changes nothing', async () => {
    const { w, source } = await sourceWorld()
    const following = (count: number) =>
      source.saveRule({
        kindId: 'reminders',
        id: remindersRuleId('ann'),
        ownerUserId: 'ann',
        name: 'x',
        enabled: true,
        config: {
          followed: Object.fromEntries(
            Array.from({ length: count }, (_, i) => [`c${i}`, { enabled: true, reminders: [] }]),
          ),
        },
      })
    ruleOf(await following(CALENDAR_NOTIFICATIONS_FOLLOWED_MAX))
    const tooMany = await following(CALENDAR_NOTIFICATIONS_FOLLOWED_MAX + 1)
    expect(tooMany).toMatchObject({ status: 'invalid', issues: [{ path: 'followed' }] })
    expect(Object.keys((await w.reminders.load('ann')).followed)).toHaveLength(
      CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
    )
  })

  it('the kind says what a calendar followed for the first time starts with, and it is no setting', async () => {
    const { w, source } = await sourceWorld()
    const kind = (await source.listKinds({})).find((k) => k.kindId === 'reminders')
    expect(kind?.defaults['suggestedReminders']).toEqual([{ minutesBefore: 30 }])
    ruleOf(
      await source.saveRule({
        kindId: 'reminders',
        id: remindersRuleId('ann'),
        ownerUserId: 'ann',
        name: 'x',
        enabled: true,
        config: { ...kind?.defaults },
      }),
    )
    expect(await w.reminders.load('ann')).toEqual(defaultCalendarNotifications())
  })

  it("nobody saves under another person's id", async () => {
    const { w, source } = await sourceWorld()
    const result = await source.saveRule({
      kindId: 'reminders',
      id: remindersRuleId('ann'),
      ownerUserId: 'bob',
      name: 'x',
      enabled: true,
      config: {},
    })
    expect(result).toEqual({ status: 'not-found' })
    expect((await w.reminders.listAll()).rules).toEqual([])
  })

  it('a row that cannot be read fails the read of its owner, and is named in the full list', async () => {
    const { w, source } = await sourceWorld()
    await w.corrupt('notify-user', 'ann')
    await expect(source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })).rejects.toThrow()
    expect(await source.listRules({ kindId: 'reminders' })).toEqual([])
    expect(w.logger.lines.join('\n')).toContain('cannot be read are left out')
  })
})

it('a deleted person leaves no rule, and nobody else loses one', async () => {
  const { w, source } = await sourceWorld()
  await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
  await source.saveRule({ ...DIGEST, ownerUserId: 'bob', config: { ...CONFIG } })
  await w.reminders.save('ann', defaultCalendarNotifications(), 5)
  await w.reminders.save('bob', defaultCalendarNotifications(), 5)
  await source.removeUser({ userId: 'ann' })
  expect((await annDigest(w)).map((r) => r.ownerUserId)).toEqual(['bob'])
  expect((await w.reminders.listAll()).rules.map((r) => r.userId)).toEqual(['bob'])
})
