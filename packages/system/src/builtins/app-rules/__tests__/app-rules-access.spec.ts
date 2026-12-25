/**
 * The access rules of `app-rules` (contract section 3), one describe per bullet. A provider here
 * is deliberately careless: it checks nothing, so only the front door stands between a person and
 * somebody else's rule.
 */
import type {
  CapCaller,
  INotificationSourceProvider,
  NotificationTargetsRead,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN,
  ANNA,
  TARGETS,
  draft,
  kind,
  rule,
  stub,
  target,
  world,
  type WorldInput,
} from './door-world.js'
import { mergeRuleConfig } from '../app-rules-service.js'
import { RULE_SOURCE_READ_TIMEOUT_MS, ruleSourcesOf } from '../rule-sources.js'

describe('who may call at all', () => {
  const verbs = (caller: CapCaller | undefined) => {
    const { door, calls } = world({ rules: [rule('r-anna', 'anna')] })
    const stamp = { caller: caller ?? ADMIN }
    // An in-process caller holds no session: the field is absent at run time.
    if (caller === undefined) Reflect.deleteProperty(stamp, 'caller')
    const ref = { addonId: 'words', id: 'r-anna' }
    return {
      calls,
      all: [
        () => door.listSources(stamp),
        () => door.list(stamp),
        () => door.save({ ...draft, ...stamp }),
        () => door.setEnabled({ ...ref, enabled: false, ...stamp }),
        () => door.delete({ ...ref, ...stamp }),
        () => door.test({ addonId: 'words', kindId: 'study', config: {}, ...stamp }),
      ],
    }
  }
  const cases: readonly (readonly [string, CapCaller | undefined])[] = [
    ['a device credential, even with features', { ...ANNA, deviceBinding: 7 }],
    ['the device credential of an administrator', { ...ADMIN, deviceBinding: 7 }],
    ['a share link or token that is no person', { userId: 'anna', isAdmin: false }],
    ['a call without a session', undefined],
  ]
  it.each(cases)('%s is refused on every verb', async (_name, caller) => {
    const { all, calls } = verbs(caller)
    for (const call of all) await expect(call()).rejects.toThrow(/forbidden/i)
    expect(calls).toEqual([])
  })
})

describe('a person sees and changes only their own rules', () => {
  const rules = [rule('r-anna', 'anna'), rule('r-bob', 'bob'), rule('r-house', null)]

  it('lists only theirs although the addon answers all, and says so in the log', async () => {
    const { door, lines } = world({ rules })
    const { rules: seen } = await door.list({ caller: ANNA })
    expect(seen.map((r) => r.id)).toEqual(['r-anna'])
    expect(lines('error')).toHaveLength(1)
  })

  it.each(['r-bob', 'r-house', 'nothing'])('%s is not-found for every change', async (id) => {
    const { door, calls } = world({ rules })
    const ref = { addonId: 'words', id, caller: ANNA }
    expect(await door.save({ ...draft, id, caller: ANNA })).toEqual({ status: 'not-found' })
    expect(await door.setEnabled({ ...ref, enabled: false })).toEqual({ status: 'not-found' })
    expect(await door.delete(ref)).toEqual({ status: 'not-found' })
    expect(calls).toEqual([])
  })

  it('cannot create a rule for somebody else, nor read their targets', async () => {
    const { door, calls } = world()
    expect(await door.save({ ...draft, ownerUserId: 'bob', caller: ANNA })).toMatchObject({
      code: 'owner-not-allowed',
    })
    await expect(door.listSources({ ownerUserId: 'bob', caller: ANNA })).rejects.toThrow(
      /forbidden/i,
    )
    expect(calls).toEqual([])
  })

  it('an administrator sees all, with names, and creates for another person', async () => {
    const { door, rows } = world({ rules })
    const { rules: seen } = await door.list({ caller: ADMIN })
    expect(seen.map((r) => [r.id, r.ownerName])).toEqual([
      ['r-anna', 'Anna'],
      ['r-bob', 'Bob'],
      ['r-house', undefined],
    ])
    await door.save({ ...draft, ownerUserId: 'bob', caller: ADMIN })
    expect(rows.get('new-1')?.ownerUserId).toBe('bob')
  })

  it('an administrator cannot name a person who does not exist, nor move a rule', async () => {
    const { door } = world({ rules })
    expect(await door.save({ ...draft, ownerUserId: 'ghost', caller: ADMIN })).toMatchObject({
      code: 'unknown-owner',
    })
    expect(
      await door.save({ ...draft, id: 'r-anna', ownerUserId: 'bob', caller: ADMIN }),
    ).toMatchObject({ code: 'owner-fixed' })
  })
})

describe('kinds', () => {
  const without: CapCaller = { ...ANNA, features: [] }

  it('a person without the feature sees neither the kind nor their rules of it', async () => {
    const { door, calls } = world({ rules: [rule('r-anna', 'anna')] })
    expect((await door.listSources({ caller: without })).sources).toEqual([])
    expect((await door.list({ caller: without })).rules).toEqual([])
    expect(await door.save({ ...draft, caller: without })).toMatchObject({ code: 'unknown-kind' })
    expect(await door.delete({ addonId: 'words', id: 'r-anna', caller: without })).toEqual({
      status: 'not-found',
    })
    expect(
      await door.test({ addonId: 'words', kindId: 'study', config: {}, caller: without }),
    ).toMatchObject({ code: 'unknown-kind' })
    expect(calls).toEqual([])
  })

  it('a house kind is for administrators, and its rule belongs to nobody', async () => {
    const { door, rows } = world({ kinds: [kind({ level: 'admin' })] })
    expect((await door.listSources({ caller: ANNA })).sources).toEqual([])
    expect(await door.save({ ...draft, caller: ANNA })).toMatchObject({ code: 'unknown-kind' })
    await door.save({ ...draft, caller: ADMIN })
    expect(rows.get('new-1')?.ownerUserId).toBeNull()
  })

  it('canCreate, canTest and readOnly are kept by the door', async () => {
    const { door, calls } = world({
      kinds: [kind({ canCreate: false, canTest: false })],
      rules: [rule('r-anna', 'anna', { readOnly: true })],
    })
    const ref = { addonId: 'words', id: 'r-anna', caller: ANNA }
    expect(await door.save({ ...draft, caller: ANNA })).toMatchObject({ code: 'cannot-create' })
    expect(
      await door.test({ addonId: 'words', kindId: 'study', config: {}, caller: ANNA }),
    ).toMatchObject({ code: 'cannot-test' })
    expect(await door.save({ ...draft, id: 'r-anna', caller: ANNA })).toMatchObject({
      code: 'read-only',
    })
    expect(await door.delete(ref)).toMatchObject({ code: 'read-only' })
    expect(calls).toEqual([])
  })
})

describe('notification targets', () => {
  const save = (config: Record<string, unknown>, input: WorldInput = {}, caller = ANNA) => {
    const w = world(input)
    return { ...w, result: w.door.save({ ...draft, config, caller }) }
  }

  it('offers the same set that a save accepts', async () => {
    const { door } = world()
    const ids = async (caller: CapCaller, ownerUserId?: string) =>
      (
        await door.listSources({ caller, ...(ownerUserId ? { ownerUserId } : {}) })
      ).targetOptions?.map((option) => option.id)
    expect(await ids(ANNA)).toEqual(['t-anna'])
    expect(await ids(ADMIN)).toEqual(['t-anna', 't-bob', 't-house'])
    expect(await ids(ADMIN, 'anna')).toEqual(['t-anna', 't-house'])
  })

  it('offers what could be read; null, never an empty list, when that is nothing', async () => {
    const unreadable = [{ addonId: 'x', error: 'down' }]
    const offered = async (read: NotificationTargetsRead | Error) =>
      (await world({ read }).door.listSources({ caller: ANNA })).targetOptions
    const some = await offered({ targets: TARGETS, unreadable })
    expect(some?.map((option) => option.id)).toEqual(['t-anna'])
    expect(await offered(new Error('down'))).toBeNull()
    expect(await offered({ targets: [], unreadable })).toBeNull()
    // Hers may be with the holder that did not answer: an empty list would say that she has none.
    expect(await offered({ targets: [target('t-bob', 'bob')], unreadable })).toBeNull()
    expect(await offered({ targets: [target('t-bob', 'bob')], unreadable: [] })).toEqual([])
  })

  it('an added target is judged against what was read; one not found then is unread, not forbidden', async () => {
    const read = { targets: TARGETS, unreadable: [{ addonId: 'x', error: 'down' }] }
    const code = async (id: string) => {
      const answer = await save({ targets: [id] }, { read }).result
      return answer.status === 'refused' ? answer.code : answer.status
    }
    expect(await code('t-anna')).toBe('saved')
    expect(await code('t-bob')).toBe('target-not-allowed')
    expect(await code('t-away')).toBe('targets-unreadable')
  })

  it('refuses somebody else’s target in the form’s nested target field', async () => {
    const { result, calls } = save({ targets: ['t-anna', 't-bob'] })
    expect(await result).toMatchObject({ code: 'target-not-allowed' })
    expect(calls).toEqual([])
  })

  it('refuses it where the form does not declare a target field', async () => {
    const { result, calls } = save({ hidden: { deep: [{ to: 't-bob' }] } })
    expect(await result).toMatchObject({ code: 'target-not-allowed' })
    expect(calls).toEqual([])
  })

  it('refuses an administrator giving a person somebody else’s target', async () => {
    const { door } = world()
    const input = { ...draft, ownerUserId: 'anna', caller: ADMIN }
    expect(await door.save({ ...input, config: { targets: ['t-bob'] } })).toMatchObject({
      code: 'target-not-allowed',
    })
    expect(await door.save({ ...input, config: { targets: ['t-house'] } })).toMatchObject({
      status: 'saved',
    })
  })

  it('undoes a new rule whose targets name a target the config did not show', async () => {
    const { result, rows, calls } = save({ to: 'BOB' }, { targetIdsOf: () => ['t-bob'] })
    expect(await result).toMatchObject({ code: 'target-not-allowed' })
    expect(calls).toEqual(['saveRule', 'deleteRule'])
    expect(rows.size).toBe(0)
  })

  it('puts an existing rule back when the addon stores a forbidden target', async () => {
    const before = rule('r-anna', 'anna', { config: { minutes: 5 } })
    const { door, rows } = world({ rules: [before], targetIdsOf: () => ['t-bob'] })
    expect(
      await door.save({ ...draft, id: 'r-anna', config: { minutes: 9 }, caller: ANNA }),
    ).toMatchObject({ code: 'target-not-allowed' })
    expect(rows.get('r-anna')?.config).toEqual({ minutes: 5 })
  })

  it('an unread target is not judged: the save says so', async () => {
    const read = { targets: [], unreadable: [{ addonId: 'x', error: 'down' }] }
    const { result, calls } = save({ targets: ['t-anna'] }, { read })
    expect(await result).toMatchObject({ code: 'targets-unreadable' })
    expect(calls).toEqual([])
  })

  describe('of a rule that is stored', () => {
    const storedWith = (...ids: readonly string[]): WorldInput => ({
      rules: [
        rule('r-anna', 'anna', {
          config: { targets: [...ids] },
          targets: { kind: 'ids', ids: [...ids] },
        }),
      ],
    })
    const edit = { ...draft, id: 'r-anna', caller: ANNA }

    // `t-bob`: ANNA was an administrator when she chose it.
    it.each(['t-gone', 't-house', 't-bob'])('%s stays when something else changes', async (id) => {
      const { door, rows } = world(storedWith(id))
      expect(await door.save({ ...edit, config: { minutes: 7 } })).toMatchObject({
        status: 'saved',
      })
      expect(rows.get('r-anna')?.config).toEqual({ targets: [id], minutes: 7 })
      for (const enabled of [false, true]) {
        const ref = { addonId: 'words', id: 'r-anna', enabled, caller: ANNA }
        expect(await door.setEnabled(ref)).toMatchObject({ status: 'saved' })
      }
    })

    it('another person’s can be taken out, and not put back', async () => {
      const { door } = world(storedWith('t-anna', 't-bob'))
      const without = { ...edit, config: { targets: ['t-anna'] } }
      expect(await door.save(without)).toMatchObject({ status: 'saved' })
      expect(await door.save({ ...edit, config: { targets: ['t-anna', 't-bob'] } })).toMatchObject({
        code: 'target-not-allowed',
      })
    })

    it('only what is added is judged', async () => {
      const { door } = world(storedWith('t-bob'))
      const add = (id: string) => door.save({ ...edit, config: { targets: ['t-bob', id] } })
      expect(await add('t-house')).toMatchObject({ code: 'target-not-allowed' })
      expect(await add('t-anna')).toMatchObject({ status: 'saved' })
    })
  })

  it('a test is held to the same targets', async () => {
    const { door, calls } = world()
    const input = { addonId: 'words', kindId: 'study', caller: ANNA }
    expect(await door.test({ ...input, config: { targets: ['t-bob'] } })).toMatchObject({
      code: 'target-not-allowed',
    })
    expect(calls).toEqual([])
    expect(await door.test({ ...input, config: { targets: ['t-anna'] } })).toEqual({
      status: 'done',
    })
  })
})

describe('an addon that answers something else', () => {
  it.each(['saved', 'conflict'] as const)('a %s rule of somebody else is not shown', async (s) => {
    const { door, lines } = world({
      rules: [rule('r-anna', 'anna')],
      provider: {
        saveRule: async () => ({ status: s, rule: rule('r-anna', 'bob', { name: 'secret' }) }),
        setRuleEnabled: async () => ({
          status: s,
          rule: rule('r-bob', 'anna', { name: 'secret' }),
        }),
      },
    })
    const saved = await door.save({ ...draft, id: 'r-anna', caller: ANNA })
    const set = await door.setEnabled({
      addonId: 'words',
      id: 'r-anna',
      enabled: true,
      caller: ANNA,
    })
    for (const answer of [saved, set]) {
      expect(answer).toMatchObject({ status: 'refused', code: 'bad-answer' })
      expect(JSON.stringify(answer)).not.toContain('secret')
    }
    expect(lines('error')).toHaveLength(2)
  })
})

describe('a save merges the config', () => {
  it('an absent key keeps its value, null clears it, a new rule starts from the defaults', async () => {
    const before = rule('r-anna', 'anna', { config: { minutes: 5, kept: null, label: 'x' } })
    const { door, rows } = world({ rules: [before] })
    await door.save({ ...draft, id: 'r-anna', config: { label: null }, caller: ANNA })
    expect(rows.get('r-anna')?.config).toEqual({ minutes: 5, kept: null })
    await door.save({ ...draft, config: { label: 'y' }, caller: ANNA })
    expect(rows.get('new-1')?.config).toEqual({ minutes: 10, label: 'y' })
    expect(mergeRuleConfig({ a: 1 }, {})).toEqual({ a: 1 })
  })

  it('passes on the rev it merged onto, and answers conflict for an older one', async () => {
    const saveRule = vi.fn<INotificationSourceProvider['saveRule']>(async () => ({
      status: 'not-found',
    }))
    const { door } = world({ rules: [rule('r-anna', 'anna', { rev: 4 })], provider: { saveRule } })
    const edit = { ...draft, id: 'r-anna', caller: ANNA }
    expect(await door.save({ ...edit, ifRev: 3 })).toMatchObject({ status: 'conflict' })
    expect(saveRule).not.toHaveBeenCalled()
    await door.save(edit)
    expect(saveRule).toHaveBeenCalledWith(expect.objectContaining({ ifRev: 4 }))
  })
})

describe('an addon that does not answer', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const never = new Promise<never>(() => undefined)

  it('is named unavailable after the bounded wait, and the others are listed', async () => {
    const { door } = world({
      rules: [rule('r-anna', 'anna')],
      more: [
        { addonId: 'off', provider: null },
        { addonId: 'slow', provider: { ...stub(), listRules: () => never } },
        { addonId: 'odd', provider: { ...stub(), listRules: async () => JSON.parse('"nothing"') } },
      ],
    })
    const answer = door.list({ caller: ANNA })
    await vi.advanceTimersByTimeAsync(RULE_SOURCE_READ_TIMEOUT_MS)
    const { rules, sources } = await answer
    expect(rules.map((r) => r.id)).toEqual(['r-anna'])
    expect(sources).toEqual([
      { addonId: 'words', status: 'ok' },
      { addonId: 'off', status: 'unavailable' },
      { addonId: 'slow', status: 'unavailable' },
      { addonId: 'odd', status: 'unavailable' },
    ])
  })

  it('a change is answered refused, never thrown', async () => {
    const { door } = world({ provider: { listKinds: () => never } })
    const answer = door.save({ ...draft, caller: ANNA })
    await vi.advanceTimersByTimeAsync(RULE_SOURCE_READ_TIMEOUT_MS)
    expect(await answer).toMatchObject({ code: 'unavailable' })
  })

  it('an installed addon with no provider now is a source; the hub copy wins', () => {
    const hub = stub()
    const sources = ruleSourcesOf(
      [
        ['words@node-b', stub()],
        ['words', hub],
      ],
      ['words', 'off'],
    )
    expect(sources.map((s) => [s.addonId, s.provider === null])).toEqual([
      ['off', true],
      ['words', false],
    ])
    expect(sources[1]?.provider).toBe(hub)
  })
})
