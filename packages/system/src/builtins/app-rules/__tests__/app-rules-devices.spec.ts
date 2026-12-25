/**
 * The devices a rule names, the house rules a person may read, and what reaches the addon about
 * the person and the language (planning#1504).
 */
import {
  APP_RULE_REFUSAL_CODES,
  type INotificationSourceProvider,
  type RuleKind,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { appRuleText } from '../rule-refusals.js'
import { ADMIN, ANNA, draft, kind, rule, world, type WorldInput } from './door-world.js'

const doors = (over: Partial<RuleKind> = {}): RuleKind =>
  kind({ defaults: { minutes: 10, doors: [] }, deviceFields: ['doors'], ...over })
const seenBy = { 1: ['anna'], 2: ['anna', 'bob'], 3: ['bob'] }
const REF = { addonId: 'words', id: 'r-anna' }

describe('devices named in a rule', () => {
  const save = (config: Record<string, unknown>, input: WorldInput = {}) => {
    const w = world({ kinds: [doors()], seenBy, ...input })
    return { ...w, result: w.door.save({ ...draft, config, caller: ANNA }) }
  }

  it('are saved only when the owner sees every one, and the hidden ones are named', async () => {
    expect(await save({ doors: [1, '2'] }).result).toMatchObject({ status: 'saved' })
    const { result, calls } = save({ doors: [1, 3, 9] })
    expect(await result).toMatchObject({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [3, 9],
    })
    expect(calls).toEqual([])
  })

  it('are judged for the OWNER, not for the administrator who saves', async () => {
    const { door, calls } = world({ kinds: [doors()], seenBy })
    const input = { ...draft, ownerUserId: 'bob', caller: ADMIN }
    expect(await door.save({ ...input, config: { doors: [1] } })).toMatchObject({
      code: 'device-not-visible',
      deviceIds: [1],
    })
    expect(calls).toEqual([])
    expect(await door.save({ ...input, config: { doors: [3] } })).toMatchObject({ status: 'saved' })
  })

  it('that cannot be judged are refused, never saved', async () => {
    const { result, calls } = save({ doors: [1] }, { seenBy: new Error('down') })
    expect(await result).toMatchObject({ code: 'devices-unreadable' })
    expect(calls).toEqual([])
    const odd = save({ doors: ['front door'] })
    expect(await odd.result).toMatchObject({ status: 'invalid', issues: [{ path: 'doors' }] })
    expect(odd.calls).toEqual([])
  })

  it('are judged again on what the addon stored, on enabling and on a test', async () => {
    const stored = rule('r-anna', 'anna', { config: { doors: [3] }, enabled: false })
    const saveRule: INotificationSourceProvider['saveRule'] = async (input) => ({
      status: 'saved',
      rule: rule('new-1', input.ownerUserId, { config: { doors: [3] } }),
    })
    const { result, calls } = save({}, { provider: { saveRule } })
    expect(await result).toMatchObject({ code: 'device-not-visible', deviceIds: [3] })
    expect(calls).toContain('deleteRule')
    const { door, calls: later } = world({ kinds: [doors()], seenBy, rules: [stored] })
    for (const caller of [ANNA, ADMIN]) {
      expect(await door.setEnabled({ ...REF, enabled: true, caller })).toMatchObject({
        code: 'device-not-visible',
      })
    }
    expect(
      await door.test({
        addonId: 'words',
        kindId: 'study',
        config: { doors: [3] },
        caller: ANNA,
      }),
    ).toMatchObject({ code: 'device-not-visible' })
    expect(later).toEqual([])
    expect(await door.setEnabled({ ...REF, enabled: false, caller: ANNA })).toMatchObject({
      status: 'saved',
    })
  })

  it('of a house rule are the administrator’s to choose', async () => {
    const { door } = world({ kinds: [doors({ level: 'admin' })], seenBy })
    expect(await door.save({ ...draft, config: { doors: [3] }, caller: ADMIN })).toMatchObject({
      status: 'saved',
    })
  })
})

describe('house rules', () => {
  const rules = [
    rule('h-seen', null, { config: { doors: [1, 2] } }),
    rule('h-hidden', null, { config: { doors: [1, 3] } }),
    rule('h-none', null),
  ]
  const readable = doors({ level: 'admin', houseRules: 'readable' })

  it('are readable, read-only, for who may use the kind and sees every device', async () => {
    const { door, calls } = world({ kinds: [readable], rules, seenBy })
    const { rules: seen, sources } = await door.list({ caller: ANNA })
    expect(seen.map((r) => [r.id, r.readOnly])).toEqual([
      ['h-seen', true],
      ['h-none', true],
    ])
    expect(sources).toEqual([{ addonId: 'words', status: 'ok' }])
    expect((await door.list({ caller: ANNA, mine: true })).rules).toEqual([])
    const [offered] = (await door.listSources({ caller: ANNA })).sources
    expect(offered?.kinds).toMatchObject([{ canCreate: false, canTest: false }])
    const change = async (id: string) => door.delete({ addonId: 'words', id, caller: ANNA })
    expect(await change('h-seen')).toMatchObject({ code: 'read-only' })
    expect(await change('h-hidden')).toEqual({ status: 'not-found' })
    expect(await door.save({ ...draft, caller: ANNA })).toMatchObject({ code: 'unknown-kind' })
    expect(calls).toEqual([])
    expect((await door.list({ caller: ADMIN })).rules.some((r) => r.readOnly)).toBe(false)
  })

  it('stay with the administrators when the kind does not say so, or the feature is missing', async () => {
    const quiet = world({ kinds: [doors({ level: 'admin' })], rules, seenBy }).door
    expect((await quiet.list({ caller: ANNA })).rules).toEqual([])
    const { door } = world({ kinds: [readable], rules, seenBy })
    expect((await door.list({ caller: { ...ANNA, features: [] } })).rules).toEqual([])
  })

  it('that cannot be judged are left out and counted', async () => {
    const { door } = world({ kinds: [readable], rules, seenBy: new Error('down') })
    const answer = await door.list({ caller: ANNA })
    expect(answer.rules.map((r) => r.id)).toEqual(['h-none'])
    expect(answer.sources).toEqual([{ addonId: 'words', status: 'partial', skipped: 2 }])
  })
})

describe('what the addon is told', () => {
  it('the form is built for the person it is for, whom a person cannot choose', async () => {
    const listKinds = vi.fn<INotificationSourceProvider['listKinds']>(async () => [kind()])
    const { door } = world({ provider: { listKinds } })
    await door.listSources({ caller: ANNA })
    await door.listSources({ caller: ADMIN, ownerUserId: 'bob', locale: 'it' })
    expect(listKinds.mock.calls.map(([input]) => input)).toEqual([
      { ownerUserId: 'anna' },
      { ownerUserId: 'bob', locale: 'it' },
    ])
    listKinds.mockClear()
    await expect(door.listSources({ caller: ANNA, ownerUserId: 'bob' })).rejects.toThrow()
    const input = { ...draft, ownerUserId: 'bob', caller: ANNA }
    expect(await door.save(input)).toMatchObject({ code: 'owner-not-allowed' })
    expect(await door.test(input)).toMatchObject({ code: 'owner-not-allowed' })
    expect(listKinds).not.toHaveBeenCalled()
  })

  it('the language reaches every change, and the door’s own refusals are in it', async () => {
    const seen: unknown[] = []
    const note = async (input: { readonly locale?: unknown }) => {
      seen.push(input.locale)
      return { status: 'done' } as const
    }
    const { door } = world({
      rules: [rule('r-anna', 'anna')],
      provider: { saveRule: note, setRuleEnabled: note, deleteRule: note, testRule: note },
    })
    const it_ = { caller: ANNA, locale: 'it' } as const
    await door.save({ ...draft, ...it_ })
    await door.save({ ...draft, id: 'r-anna', ...it_ })
    await door.setEnabled({ ...REF, enabled: false, ...it_ })
    await door.delete({ ...REF, ...it_ })
    await door.test({ ...draft, ...it_ })
    expect(seen).toEqual(['it', 'it', 'it', 'it', 'it'])
    const refused = await door.save({ ...draft, kindId: 'none', ...it_ })
    expect(refused).toMatchObject({ message: appRuleText('it', 'unknown-kind') })
  })

  it('every refusal has a text in both languages', () => {
    for (const code of APP_RULE_REFUSAL_CODES) {
      expect(appRuleText('it', code)).not.toBe(appRuleText('en', code))
    }
  })
})
