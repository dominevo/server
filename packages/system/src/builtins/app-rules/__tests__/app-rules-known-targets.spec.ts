/**
 * What a rule is answered with about the devices it names (planning#1574): their names and whether
 * they are switched on, or nothing at all. An id that is missing from the answer means "gone".
 */
import {
  AppRuleChangeResultSchema,
  AppRuleListSchema,
  type CapCaller,
  type NotificationTargetsRead,
  type SourceRule,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ADMIN, ANNA, TARGETS, draft, kind, rule, target, world } from './door-world.js'

const OFF = { ...target('t-off', 'anna'), enabled: false }
const ALL: NotificationTargetsRead = { targets: [...TARGETS, OFF], unreadable: [] }
const PARTIAL: NotificationTargetsRead = {
  targets: ALL.targets,
  unreadable: [{ addonId: 'notifiers', error: 'timeout' }],
}
const ANNA_ON = { id: 't-anna', label: 'T-ANNA', enabled: true }
const ANNA_OFF = { id: 't-off', label: 'T-OFF', enabled: false }
const HOUSE_ON = { id: 't-house', label: 'T-HOUSE', enabled: true }
const BOB_ON = { id: 't-bob', label: 'T-BOB', enabled: true }

function sendsTo(...ids: readonly string[]): SourceRule {
  return rule('r', 'anna', {
    config: { targets: [...ids] },
    targets: { kind: 'ids', ids: [...ids] },
  })
}

const cases: readonly (readonly [
  string,
  CapCaller,
  readonly string[],
  NotificationTargetsRead | Error,
  readonly object[] | undefined,
])[] = [
  ['switched on and switched off', ANNA, ['t-anna', 't-off'], ALL, [ANNA_ON, ANNA_OFF]],
  ['one that is gone is left out', ANNA, ['t-anna', 'gone'], ALL, [ANNA_ON]],
  ['all gone', ANNA, ['gone'], ALL, []],
  ['none chosen', ANNA, [], ALL, []],
  ['of nobody, given by an administrator', ANNA, ['t-house'], ALL, [HOUSE_ON]],
  ['of another person: nothing about any', ANNA, ['t-anna', 't-bob'], ALL, undefined],
  ['of another person, for an administrator', ADMIN, ['t-anna', 't-bob'], ALL, [ANNA_ON, BOB_ON]],
  ['not all could be read, these were', ANNA, ['t-off'], PARTIAL, [ANNA_OFF]],
  ['one could not be read: nothing about any', ANNA, ['t-anna', 'gone'], PARTIAL, undefined],
  ['none could be read', ANNA, ['t-anna'], new Error('down'), undefined],
]

describe('the devices a rule names', () => {
  it.each(cases)('%s', async (_name, caller, ids, read, known) => {
    const { door } = world({ rules: [sendsTo(...ids)], read })
    const list = await door.list({ caller })
    expect(AppRuleListSchema.parse(list)).toEqual(list)
    expect(list.rules).toHaveLength(1)
    expect(list.rules[0]?.knownTargets).toEqual(known)
    expect(Object.hasOwn(list.rules[0] ?? {}, 'knownTargets')).toBe(known !== undefined)
    if (caller === ANNA) expect(JSON.stringify(list)).not.toContain('T-BOB')
  })

  it.each(cases)('switched off, the change answers the same: %s', async (_n, caller, ids, read) => {
    const { door } = world({ rules: [sendsTo(...ids)], read })
    const answer = await door.setEnabled({ addonId: 'words', id: 'r', enabled: false, caller })
    const [listed] = (await door.list({ caller })).rules
    expect(AppRuleChangeResultSchema.parse(answer)).toEqual(answer)
    if (answer.status !== 'saved') throw new Error(answer.status)
    expect({ ...answer.rule, addonId: 'words' }).toEqual({
      ...listed,
      ...(listed?.ownerName !== undefined ? { ownerName: undefined } : {}),
    })
  })

  it('a rule to all of its owner’s devices names none', async () => {
    const own = rule('r', 'anna', { targets: { kind: 'own-devices' } })
    const [read] = (await world({ rules: [own] }).door.list({ caller: ANNA })).rules
    expect(read).not.toHaveProperty('knownTargets')
  })

  it('the reader of a house rule learns neither ids nor names', async () => {
    const house = { ...sendsTo('t-house'), ownerUserId: null }
    const kinds = [kind({ houseRules: 'readable', targetFields: ['targets'] })]
    const { door } = world({ kinds, rules: [house] })
    const list = await door.list({ caller: ANNA })
    expect(list.rules).toMatchObject([{ targets: { kind: 'not-shown' } }])
    expect(list.rules[0]).not.toHaveProperty('knownTargets')
    expect(JSON.stringify(list)).not.toMatch(/t-house/i)
    const [forAdmin] = (await door.list({ caller: ADMIN })).rules
    expect(forAdmin?.knownTargets).toEqual([HOUSE_ON])
  })
})

describe('every change that answers a rule', () => {
  const ref = { addonId: 'words', id: 'r', caller: ANNA }
  const conflict = async () => ({ status: 'conflict' as const, rule: sendsTo('t-off') })
  const provider = { saveRule: conflict, setRuleEnabled: conflict, deleteRule: conflict }
  const knownOf = (known: readonly object[]) => ({ rule: { knownTargets: known } })

  it('a new rule', async () => {
    const config = { targets: ['t-anna'] }
    const answer = await world().door.save({ ...draft, config, caller: ANNA })
    expect(answer).toMatchObject({ status: 'saved', ...knownOf([ANNA_ON]) })
  })

  it('a changed one', async () => {
    const { door } = world({ rules: [sendsTo('t-anna')], read: ALL })
    const answer = await door.save({
      ...draft,
      id: 'r',
      config: { targets: ['t-off'] },
      caller: ANNA,
    })
    expect(answer).toMatchObject({ status: 'saved', ...knownOf([ANNA_OFF]) })
  })

  it('a conflict the door sees, and one the addon sees', async () => {
    const seen = world({ rules: [sendsTo('t-off')], read: ALL })
    expect(await seen.door.save({ ...draft, id: 'r', ifRev: 9, caller: ANNA })).toMatchObject({
      status: 'conflict',
      ...knownOf([ANNA_OFF]),
    })
    const { door } = world({ rules: [sendsTo('t-off')], read: ALL, provider })
    for (const answer of [
      await door.save({ ...draft, id: 'r', caller: ANNA }),
      await door.setEnabled({ ...ref, enabled: false }),
      await door.delete(ref),
    ]) {
      expect(answer).toMatchObject({ status: 'conflict', ...knownOf([ANNA_OFF]) })
    }
  })
})

describe('the targets a form offers', () => {
  it('each says whether it is switched on; one that is off stays listed', async () => {
    const { targetOptions } = await world({ read: ALL }).door.listSources({ caller: ANNA })
    expect(targetOptions).toEqual([
      { ...ANNA_ON, kindId: 'push' },
      { ...ANNA_OFF, kindId: 'push' },
    ])
  })
})
