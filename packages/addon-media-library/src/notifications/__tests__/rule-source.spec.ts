import type { ConfigOption } from '@dominevo/types'
import { RuleKindSchema, SourceRuleListSchema } from '@dominevo/types/notification-source'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import { readyRecordKinds, ReadyRuleBodySchema } from '../record-kinds.js'
import { createReadyRuleSource } from '../rule-source.js'
import { ReadyRuleStore } from '../rule-store.js'
import { type TokenOf, titleTokens } from '../title-tokens.js'
import { MOVIE_KEY, recordsWorld, SERIES_KEY } from './support.js'

let world: Awaited<ReturnType<typeof recordsWorld>>
let source: ReturnType<typeof createReadyRuleSource>
let asked: (string | undefined)[]
let offered: readonly ConfigOption[]
let secret: string | null
let tokenOf: TokenOf

beforeEach(async () => {
  world = await recordsWorld()
  asked = []
  secret = 'k'
  tokenOf = await titleTokens(async () => 'k')
  offered = [{ value: MOVIE_KEY, label: 'Il faro' }]
  source = createReadyRuleSource({
    store: new ReadyRuleStore(world.records.kind(readyRecordKinds['ready-rules']), () => 5),
    titles: async (userId) => {
      asked.push(userId)
      return offered
    },
    tokens: () => titleTokens(async () => secret),
    logger: recordingLogger(),
    newId: () => 'n1',
  })
})

const mine = {
  kindId: 'ready',
  id: 'me:anna',
  ownerUserId: 'anna',
  name: 'x',
  enabled: true,
  config: { targetIds: ['phone'] },
}
const house = {
  kindId: 'ready-everyone',
  ownerUserId: null,
  name: 'Family',
  enabled: true,
  config: { targetIds: ['phone'] },
}

describe('the kinds', () => {
  it('one for me, one administrators make for everyone; the titles are what that person may see', async () => {
    const kinds = await source.listKinds({ locale: 'it', ownerUserId: 'anna' })
    for (const kind of kinds) expect(RuleKindSchema.safeParse(kind).error).toBeUndefined()
    expect(kinds.map((k) => [k.kindId, k.level, k.cardinality, k.targetFields])).toEqual([
      ['ready', 'personal', 'one-per-person', ['targetIds']],
      ['ready-everyone', 'admin', 'many', ['targetIds']],
    ])
    expect(asked).toEqual(['anna'])
  })
})

describe('the rules', () => {
  it('a person who saved nothing has a rule that is off and sends nowhere', async () => {
    const { rules } = await source.listRules({ ownerUserId: 'anna' })
    expect(rules).toMatchObject([
      { id: 'me:anna', rev: 0, enabled: false, targets: { kind: 'ids', ids: [] } },
    ])
  })

  it('is listed to its owner only; the house rules to neither person', async () => {
    await source.saveRule(mine)
    await source.saveRule(house)
    const ids = async (ownerUserId: string | null | undefined): Promise<string[]> => {
      const list = SourceRuleListSchema.parse(
        await source.listRules(ownerUserId === undefined ? {} : { ownerUserId }),
      )
      return list.rules.map((rule) => rule.id).toSorted()
    }
    expect(await ids('anna')).toEqual(['me:anna'])
    expect(await ids(null)).toEqual(['house:n1'])
    expect(await ids(undefined)).toEqual(['house:n1', 'me:anna'])
  })

  it('a second save over an old revision is a conflict', async () => {
    await source.saveRule({ ...mine, ifRev: 0 })
    expect(await source.saveRule({ ...mine, ifRev: 0, enabled: false })).toMatchObject({
      status: 'conflict',
      rule: { rev: 1, enabled: true },
    })
  })

  it("another person's id, an unknown title and a nameless rule are refused", async () => {
    expect(await source.saveRule({ ...mine, ownerUserId: 'bob' })).toEqual({ status: 'not-found' })
    expect(await source.saveRule({ ...mine, config: { titles: ['nope'] } })).toMatchObject({
      status: 'invalid',
      issues: [{ path: 'titles' }],
    })
    expect(await source.saveRule({ ...house, name: ' ' })).toMatchObject({ status: 'invalid' })
  })

  it.each([
    'titles',
    'exceptTitles',
  ])('a title the person cannot see is refused in %s, and not named as existing', async (field) => {
    const unseen = {
      ...mine,
      config: { ...mine.config, [field]: [tokenOf(MOVIE_KEY), tokenOf(SERIES_KEY)] },
    }
    expect(await source.saveRule(unseen)).toMatchObject({
      status: 'invalid',
      issues: [{ path: field }],
    })
    expect(asked).toEqual(['anna'])
    expect((await source.listRules({ ownerUserId: 'anna' })).rules).toMatchObject([{ rev: 0 }])
    const forAll = { ...house, config: { ...house.config, [field]: [tokenOf(SERIES_KEY)] } }
    expect(await source.saveRule(forAll)).toMatchObject({ status: 'invalid' })
  })

  it('a title already in the rule may stay when it is not offered any more', async () => {
    const config = { ...mine.config, exceptTitles: [tokenOf(MOVIE_KEY)] }
    expect(await source.saveRule({ ...mine, config })).toMatchObject({ status: 'saved' })
    offered = []
    const again = { ...mine, enabled: false, config }
    expect(await source.saveRule(again)).toMatchObject({ status: 'saved' })
  })

  it('a title its reader may not see is not named, and a save by them keeps it', async () => {
    const both = [
      { value: MOVIE_KEY, label: 'Il faro' },
      { value: SERIES_KEY, label: 'Costa Nord' },
    ]
    offered = both
    const titles = both.map(({ value }) => tokenOf(value))
    const config = { ...house.config, scope: 'chosen', titles }
    expect(await source.saveRule({ ...house, config })).toMatchObject({ status: 'saved' })
    // An administrator with an age limit reads: the form is made for them, the list is not.
    offered = both.slice(0, 1)
    const read = {
      ...(await source.listRules({})),
      kinds: await source.listKinds({ ownerUserId: 'boss' }),
    }
    const told = JSON.stringify(read)
    for (const name of [MOVIE_KEY, SERIES_KEY, 'Costa Nord']) expect(told).not.toContain(name)
    const labels = (kindId: string): readonly string[] =>
      read.kinds
        .find((kind) => kind.kindId === kindId)
        ?.form.sections.flatMap((section) => section.fields)
        .flatMap((field) =>
          'key' in field && field.key === 'titles' && 'options' in field ? field.options : [],
        )
        .map(({ label }) => String(label)) ?? []
    expect(labels('ready-everyone')).toEqual([
      'Il faro',
      'A title you cannot see, or that is no longer followed',
    ])
    expect(labels('ready')).toEqual(['Il faro'])
    const [rule] = read.rules
    expect(rule?.config['titles']).toEqual(titles)
    const saved = await source.saveRule({
      ...house,
      id: 'house:n1',
      name: 'Renamed',
      config: { ...rule?.config },
    })
    expect(saved).toMatchObject({ status: 'saved', rule: { name: 'Renamed' } })
    const stored = await world.records.kind(readyRecordKinds['ready-rules']).get('house:n1')
    expect(stored?.data.config.titles).toEqual([MOVIE_KEY, SERIES_KEY])
  })

  it('a stored key is not taken from outside, and without its secret nothing is handed out', async () => {
    const raw = { ...mine, config: { ...mine.config, titles: [MOVIE_KEY] } }
    expect(await source.saveRule(raw)).toMatchObject({ status: 'invalid' })
    secret = null
    await expect(source.listRules({})).rejects.toThrow()
    await expect(source.listKinds({})).rejects.toThrow()
  })

  it('keeps a setting of a later version', async () => {
    await source.saveRule({ ...mine, config: { ...mine.config, later: 1 } })
    const { rules } = await source.listRules({ ownerUserId: 'anna' })
    expect(rules[0]?.config).toMatchObject({ later: 1 })
  })

  it('reads a stored delivery this version does not know as never chosen (planning#1636)', () => {
    const stored = {
      ownerUserId: 'anna',
      name: 'r',
      enabled: true,
      config: {},
      rev: 1,
      createdAt: 1,
      updatedAt: 1,
    }
    const read = ReadyRuleBodySchema.parse({ ...stored, delivery: { keepInFrontMin: 10 } })
    expect(read).toMatchObject({ enabled: true, delivery: {} })
    expect(ReadyRuleBodySchema.parse(stored)).not.toHaveProperty('delivery')
  })

  it('keeps how it is delivered beside the settings (planning#1636)', async () => {
    const first = await source.saveRule(mine)
    expect(first.status === 'saved' && 'delivery' in first.rule).toBe(false)
    for (const [delivery, stored] of [
      [{ keepInFrontMin: 5 as const }, { keepInFrontMin: 5 }],
      [undefined, { keepInFrontMin: 5 }],
      [{}, {}],
    ] as const) {
      await source.saveRule({ ...mine, ...(delivery !== undefined ? { delivery } : {}) })
      const [rule] = (await source.listRules({ ownerUserId: 'anna' })).rules
      expect(rule?.delivery).toEqual(stored)
      expect(rule?.config).not.toHaveProperty('delivery')
    }
    await source.saveRule({ ...house, delivery: { keepInFrontMin: 1 } })
    await source.setRuleEnabled({ id: 'house:n1', enabled: false })
    const [forAll] = (await source.listRules({ ownerUserId: null })).rules
    expect(forAll).toMatchObject({ enabled: false, delivery: { keepInFrontMin: 1 } })
  })

  it('goes with its owner', async () => {
    await source.saveRule(mine)
    await source.removeUser({ userId: 'anna' })
    expect((await source.listRules({})).rules).toEqual([])
  })
})
