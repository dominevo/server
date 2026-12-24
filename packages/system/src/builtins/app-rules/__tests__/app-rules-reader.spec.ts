/**
 * What a person who may only READ a house rule is told (planning#1504): the rule, never the phones
 * of other people it sends to.
 */
import {
  AppRuleListSchema,
  AppRuleSourcesSchema,
  type AppRuleTargets,
  type INotificationSourceProvider,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ADMIN, ANNA, draft, kind, rule, world } from './door-world.js'

const PHONE = 'bob-phone'
const NOT_SHOWN: AppRuleTargets = { kind: 'not-shown' }
const readable = kind({
  level: 'admin',
  houseRules: 'readable',
  defaults: { minutes: 10, phones: [PHONE] },
  targetFields: ['phones'],
})
const config = (over: Record<string, unknown>) =>
  rule('h', null, { config: { minutes: 5, ...over }, targets: { kind: 'ids', ids: [PHONE] } })

describe('a house rule a person may only read', () => {
  it.each([
    ['in a declared field', { phones: [PHONE] }, { minutes: 5 }],
    ['of a field that names no known target', { phones: ['long-gone'] }, { minutes: 5 }],
    ['in a target field of the form that is not declared', { targets: ['x'] }, { minutes: 5 }],
    [
      'in a nested one, whose neighbours stay',
      { where: { targets: ['x'], room: 'hall' } },
      { minutes: 5, where: { room: 'hall' } },
    ],
    ['in a field nobody declared', { extra: PHONE, more: [PHONE] }, { minutes: 5 }],
    [
      'as a key, or deep in a list',
      { per: { [PHONE]: { loud: true } }, steps: [{ to: PHONE, wait: 1 }] },
      { minutes: 5, per: {}, steps: [{ wait: 1 }] },
    ],
  ])('says nothing of a target %s', async (_where, over, shown) => {
    const { door } = world({ kinds: [readable], rules: [config(over)] })
    const list = await door.list({ caller: ANNA })
    expect(list.rules).toMatchObject([{ id: 'h', targets: NOT_SHOWN, readOnly: true }])
    expect(list.rules[0]?.config).toEqual(shown)
    expect(JSON.stringify(list)).not.toContain(PHONE)
    expect(AppRuleListSchema.parse(list)).toEqual(list)
    const [forAdmin] = (await door.list({ caller: ADMIN })).rules
    expect(forAdmin).toMatchObject({ config: over, targets: { kind: 'ids', ids: [PHONE] } })
  })

  it('that sends to nobody is not told apart', async () => {
    const { door } = world({ kinds: [readable], rules: [rule('h', null)] })
    expect((await door.list({ caller: ANNA })).rules).toMatchObject([{ targets: NOT_SHOWN }])
  })

  it('has a kind whose defaults say nothing of them either, and that an app can read', async () => {
    const { door } = world({ kinds: [readable] })
    const read = await door.listSources({ caller: ANNA })
    expect(read.sources[0]?.kinds[0]?.defaults).toEqual({ minutes: 10 })
    expect(AppRuleSourcesSchema.parse(read)).toEqual(read)
    const [forAdmin] = (await door.listSources({ caller: ADMIN })).sources
    expect(forAdmin?.kinds[0]?.defaults).toEqual({ minutes: 10, phones: [PHONE] })
  })

  it('of a personal kind too, whose own rules stay whole', async () => {
    const own = rule('mine', 'anna', {
      config: { phones: ['t-anna'] },
      targets: { kind: 'ids', ids: ['t-anna'] },
    })
    const { door } = world({
      kinds: [{ ...readable, level: 'personal' }],
      rules: [own, config({ phones: [PHONE] })],
    })
    const { rules } = await door.list({ caller: ANNA })
    expect(rules).toMatchObject([
      { id: 'mine', config: own.config, targets: own.targets },
      { id: 'h', config: { minutes: 5 }, targets: NOT_SHOWN },
    ])
  })
})

describe('"not shown" is the door’s word only', () => {
  const said = Object.assign(rule('r-anna', 'anna'), { targets: NOT_SHOWN })

  it('an addon that lists it has a rule that cannot be read', async () => {
    const listRules = async () => ({ rules: [said, rule('r-2', 'anna')] })
    const { door } = world({ provider: { listRules } })
    const list = await door.list({ caller: ANNA })
    expect(list.rules.map((r) => r.id)).toEqual(['r-2'])
    expect(list.sources).toEqual([{ addonId: 'words', status: 'partial', skipped: 1 }])
  })

  it('a save or a test that sends it for a target field is refused', async () => {
    const { door, calls } = world({ kinds: [kind({ canTest: true })] })
    for (const sent of [{ targets: NOT_SHOWN }, { where: { targets: NOT_SHOWN } }]) {
      const input = { ...draft, config: sent, caller: ANNA }
      expect(await door.save(input)).toMatchObject({ code: 'target-not-allowed' })
      expect(await door.test(input)).toMatchObject({ code: 'target-not-allowed' })
    }
    expect(calls).toEqual([])
  })
})

it('a declared target field is judged on a save, whatever the form calls it', async () => {
  const phones = kind({ defaults: { phones: [] }, targetFields: ['phones'] })
  const { door, calls } = world({ kinds: [phones] })
  const input = { ...draft, config: { phones: ['nobody-knows'] }, caller: ANNA }
  expect(await door.save(input)).toMatchObject({ code: 'target-not-allowed' })
  expect(calls).toEqual([])
})

it('an unreadable rule with no owner is not known to a person who names it', async () => {
  const listRules: INotificationSourceProvider['listRules'] = async () => ({
    rules: [],
    unreadable: [{ id: 'r-lost' }],
  })
  const { door } = world({ provider: { listRules } })
  const ref = { addonId: 'words', id: 'r-lost' }
  for (const caller of [ANNA, ADMIN]) {
    const expected = caller === ANNA ? { status: 'not-found' } : { code: 'rule-unreadable' }
    expect(await door.delete({ ...ref, caller })).toMatchObject(expected)
    expect(await door.setEnabled({ ...ref, enabled: true, caller })).toMatchObject(expected)
    expect(await door.save({ ...draft, id: 'r-lost', caller })).toMatchObject(expected)
  }
})
