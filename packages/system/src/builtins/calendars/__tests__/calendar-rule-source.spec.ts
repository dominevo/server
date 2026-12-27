/** The calendars' rules behind the common rules capability (planning#1504). */
import {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  defaultCalendarNotifications,
  RuleKindSchema,
  type RuleChangeResult,
  type SourceRule,
} from '@dominevo/types'
import { appRulesContractFixture } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { createCalendarRuleSource, remindersRuleId } from '../calendar-rule-source.js'
import { DigestRuleBodySchema } from '../digest/digest-rule.js'
import { CalendarNotifyUserBodySchema } from '../record-kinds.js'
import { CONFIG, digestBodyRow, digestWorld, W0, type DigestWorld } from './support/digest-world.js'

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

const PHONE = { kind: 'ids', ids: ['phone'] }
const DIGEST = { kindId: 'digest', ownerUserId: 'ann', name: 'Morning', enabled: true } as const

async function annDigest(w: DigestWorld) {
  return (await w.store.list()).rules
}

describe('digests', () => {
  it('a new one is stored with its owner, listed, and keeps a setting this version does not know', async () => {
    const { source } = await sourceWorld()
    const saved = ruleOf(await source.saveRule({ ...DIGEST, config: { ...CONFIG, later: 'x' } }))
    expect(saved).toMatchObject({ id: 'new1', ownerUserId: 'ann', rev: 1, targets: PHONE })
    expect(saved.config).toMatchObject({ later: 'x' })
    expect(saved.summary).toBe('07:00 · 7 days ahead · every calendar')
    const { rules: listed } = await source.listRules({ kindId: 'digest', ownerUserId: 'ann' })
    expect(listed.map((r) => r.id)).toEqual(['new1'])
    expect(await source.listRules({ kindId: 'digest', ownerUserId: 'bob' })).toEqual({ rules: [] })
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

  it('says when it last sent, and nothing before it did', async () => {
    const { w, source } = await sourceWorld()
    const saved = ruleOf(await source.saveRule({ ...DIGEST, config: { ...CONFIG } }))
    expect(saved).not.toHaveProperty('lastSentAt')
    await w.store.update('new1', (r) => ({ ...r, lastSentAt: W0 }))
    const { rules } = await source.listRules({ kindId: 'digest', ownerUserId: 'ann' })
    expect(rules[0]?.lastSentAt).toBe(W0)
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
  it('the form says that no destination means nothing is sent', async () => {
    const { source } = await sourceWorld()
    const help = async (locale: 'en' | 'it') => {
      const kinds = await source.listKinds({ locale })
      const fields = kinds
        .find((kind) => kind.kindId === 'reminders')
        ?.form.sections.flatMap((section) => section.fields)
      const field = fields?.find((candidate) => candidate.key === 'destinationIds')
      return field !== undefined && 'description' in field ? field.description : undefined
    }
    expect(await help('en')).toBe('With none chosen, nothing is sent.')
    expect(await help('it')).toBe('Se non ne scegli nessuno, non viene inviato nulla.')
  })

  it('a person who never saved has the defaults at rev 0; nobody else is invented', async () => {
    const { source } = await sourceWorld()
    const [mine] = (await source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })).rules
    const { remindersEnabled, ...config } = defaultCalendarNotifications()
    expect(mine).toMatchObject({ id: 'reminders:ann', rev: 0, enabled: remindersEnabled })
    expect(mine?.config).toEqual(config)
    // No device chosen: it sends to nobody, and never to "all of their devices".
    expect(mine?.targets).toEqual({ kind: 'ids', ids: [] })
    const example = appRulesContractFixture.list.rules.find((r) => r.kindId === 'reminders')
    expect(mine?.targets).toEqual(example?.targets)
    expect(await source.listRules({ kindId: 'reminders' })).toEqual({ rules: [] })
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
    const [mine] = (await source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })).rules
    expect(mine).toMatchObject({ enabled: true, rev: 50, targets: PHONE })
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
    expect(saved.targets).toEqual({ kind: 'ids', ids: ['chat'] })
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

  it('a row that cannot be read is named to its owner and in the full list, and hides nothing else', async () => {
    const { w, source } = await sourceWorld()
    await source.saveRule({ ...DIGEST, config: { ...CONFIG } })
    await w.corrupt('notify-user', 'ann')
    await w.corrupt('digest-rules', 'broken')
    const reminders = { id: 'reminders:ann', kindId: 'reminders', ownerUserId: 'ann' }
    const digest = { id: 'broken', kindId: 'digest', ownerUserId: 'ann' }
    for (const query of [{}, { ownerUserId: 'ann' }]) {
      const { rules, unreadable } = await source.listRules(query)
      expect(rules.map((r) => r.id)).toEqual(['new1'])
      expect(unreadable).toEqual([reminders, digest])
    }
    expect((await source.listRules({ ownerUserId: 'bob' })).unreadable).toBeUndefined()
    expect(await source.listRules({ ownerUserId: null })).toEqual({ rules: [] })
  })

  it('a stored setting this version does not know survives a save and a switch', async () => {
    const { w, source } = await sourceWorld()
    const home = { enabled: true, reminders: [], colour: 'later' }
    const config = { followed: { home }, quiet: { from: 1 } }
    const save = { kindId: 'reminders', id: 'reminders:ann', ownerUserId: 'ann', name: 'x' }
    const first = ruleOf(await source.saveRule({ ...save, enabled: true, config }))
    expect(first.config).toMatchObject(config)
    ruleOf(await source.setRuleEnabled({ id: first.id, enabled: false }))
    const [stored] = (await source.listRules({ kindId: 'reminders', ownerUserId: 'ann' })).rules
    expect(stored?.config).toMatchObject(config)
    expect(await w.reminders.load('ann')).toMatchObject({ ...config, remindersEnabled: false })
  })
})

describe('the language of an answer', () => {
  const it_ = { locale: 'it' } as const

  it('is the one asked for: summaries, what is wrong, and a refusal', async () => {
    const { source } = await sourceWorld()
    const digest = { ...DIGEST, config: { ...CONFIG } }
    const created = ruleOf(await source.saveRule({ ...digest, ...it_ }))
    expect(created.summary).toContain('tutti i calendari')
    const off = ruleOf(await source.setRuleEnabled({ id: created.id, enabled: false, ...it_ }))
    expect(off.summary).toBe(created.summary)
    const issuesOf = async (locale: 'en' | 'it') => {
      const bad = { ...CONFIG, horizonDays: 0 }
      const answers = [
        await source.saveRule({ ...DIGEST, name: '', config: { ...CONFIG }, locale }),
        await source.saveRule({ ...DIGEST, config: bad, locale }),
        await source.testRule({ ...DIGEST, config: {}, locale }),
      ]
      return answers.flatMap((answer) =>
        answer.status === 'invalid'
          ? answer.issues.map((issue) => issue.message)
          : answer.status === 'refused'
            ? [answer.message]
            : [],
      )
    }
    const [en, italian] = [await issuesOf('en'), await issuesOf('it')]
    expect(en).toHaveLength(3)
    en.forEach((message, index) => expect(italian[index]).not.toBe(message))
  })
})

it('both kinds are readable at the door, and stay with their owner and the administrators', async () => {
  const { source } = await sourceWorld()
  for (const kind of await source.listKinds({ ownerUserId: 'ann' })) {
    expect(RuleKindSchema.safeParse(kind).success).toBe(true)
    expect(kind.houseRules).toBeUndefined()
  }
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

/** Beside the name, never in the settings (planning#1636). */
describe('how a rule is delivered', () => {
  it.each([
    'digest',
    'reminders',
  ])('%s: kept as chosen, by a save that does not name it too', async (kindId) => {
    const { source } = await sourceWorld()
    const reminders = kindId === 'reminders'
    const base = {
      ...DIGEST,
      kindId,
      config: reminders ? { destinationIds: ['phone'] } : { ...CONFIG },
      ...(reminders ? { id: remindersRuleId('ann') } : {}),
    }
    const first = ruleOf(await source.saveRule({ ...base }))
    expect(first).not.toHaveProperty('delivery')
    const again = { ...base, id: first.id }
    const chosen = ruleOf(await source.saveRule({ ...again, delivery: { keepInFrontMin: 5 } }))
    expect(chosen.delivery).toEqual({ keepInFrontMin: 5 })
    expect(chosen.config).not.toHaveProperty('delivery')
    expect(ruleOf(await source.saveRule(again)).delivery).toEqual({ keepInFrontMin: 5 })
    expect(ruleOf(await source.setRuleEnabled({ id: first.id, enabled: false })).delivery).toEqual({
      keepInFrontMin: 5,
    })
    const { rules } = await source.listRules({ kindId, ownerUserId: 'ann' })
    expect(rules[0]?.delivery).toEqual({ keepInFrontMin: 5 })
    expect(ruleOf(await source.saveRule({ ...again, delivery: {} })).delivery).toEqual({})
  })
  it('a stored choice this version does not know reads as never chosen', () => {
    const delivery = { keepInFrontMin: 10 }
    expect(DigestRuleBodySchema.parse({ ...digestBodyRow(), delivery }).delivery).toEqual({})
    const reminders = {
      ...defaultCalendarNotifications(),
      ownerUserId: 'ann',
      updatedAt: 1,
      delivery,
    }
    expect(CalendarNotifyUserBodySchema.parse(reminders).delivery).toEqual({})
  })
})
