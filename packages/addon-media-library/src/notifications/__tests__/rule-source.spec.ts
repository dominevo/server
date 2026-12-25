import type { ConfigOption } from '@dominevo/types'
import { RuleKindSchema, SourceRuleListSchema } from '@dominevo/types/notification-source'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import { readyRecordKinds } from '../record-kinds.js'
import { createReadyRuleSource } from '../rule-source.js'
import { ReadyRuleStore } from '../rule-store.js'
import { MOVIE_KEY, recordsWorld, SERIES_KEY } from './support.js'

let world: Awaited<ReturnType<typeof recordsWorld>>
let source: ReturnType<typeof createReadyRuleSource>
let asked: (string | undefined)[]
let offered: readonly ConfigOption[]

beforeEach(async () => {
  world = await recordsWorld()
  asked = []
  offered = [{ value: MOVIE_KEY, label: 'Il faro' }]
  source = createReadyRuleSource({
    store: new ReadyRuleStore(world.records.kind(readyRecordKinds['ready-rules']), () => 5),
    titles: async (userId) => {
      asked.push(userId)
      return offered
    },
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
      issues: [{ path: 'titles.0' }],
    })
    expect(await source.saveRule({ ...house, name: ' ' })).toMatchObject({ status: 'invalid' })
  })

  it.each([
    'titles',
    'exceptTitles',
  ])('a title the person cannot see is refused in %s, and not named as existing', async (field) => {
    const unseen = { ...mine, config: { ...mine.config, [field]: [MOVIE_KEY, SERIES_KEY] } }
    expect(await source.saveRule(unseen)).toMatchObject({
      status: 'invalid',
      issues: [{ path: field }],
    })
    expect(asked).toEqual(['anna'])
    expect((await source.listRules({ ownerUserId: 'anna' })).rules).toMatchObject([{ rev: 0 }])
    const forAll = { ...house, config: { ...house.config, [field]: [SERIES_KEY] } }
    expect(await source.saveRule(forAll)).toMatchObject({ status: 'invalid' })
  })

  it('a title already in the rule may stay when it is not offered any more', async () => {
    const config = { ...mine.config, exceptTitles: [MOVIE_KEY] }
    expect(await source.saveRule({ ...mine, config })).toMatchObject({ status: 'saved' })
    offered = []
    const again = { ...mine, enabled: false, config }
    expect(await source.saveRule(again)).toMatchObject({ status: 'saved' })
  })

  it('keeps a setting of a later version', async () => {
    await source.saveRule({ ...mine, config: { ...mine.config, later: 1 } })
    const { rules } = await source.listRules({ ownerUserId: 'anna' })
    expect(rules[0]?.config).toMatchObject({ later: 1 })
  })

  it('goes with its owner', async () => {
    await source.saveRule(mine)
    await source.removeUser({ userId: 'anna' })
    expect((await source.listRules({})).rules).toEqual([])
  })
})
