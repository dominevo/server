/**
 * planning#1481, the rule half: what a save refuses, what a delete cleans, and which rows are
 * held at all (alarm and critical never; another camera or recipient never).
 *
 * Disarm: drop the loop walk in `assertReplaces` -> the loop cases fail; drop `dropReplacesOf` ->
 * the delete cases fail; drop the priority / exempt checks in `coverWinnersFor` -> the exempt cases fail.
 */
import type { InMemoryRecords, NcRule, NcRuleInput } from '@dominevo/types'
import { NcRuleInputSchema } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ncRecordKinds } from '../record-kinds.js'
import { assertReplaces, mayNameFor, NcReplacesRefusal } from '../replaces-guard.js'
import { coverHoldMs, coverWinnersFor } from '../replace-cover.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

function input(name: string, overrides: Record<string, unknown> = {}): NcRuleInput {
  return NcRuleInputSchema.parse({
    name,
    delivery: 'immediate',
    targets: [{ targetId: 'phone' }],
    conditions: { classes: ['person'], devices: [104] },
    ...overrides,
  })
}

function newStore(world: InMemoryRecords): NcRuleStore {
  let seq = 0
  return new NcRuleStore({
    kind: world.records.kind(ncRecordKinds.rules),
    logger: makeSilentLogger(),
    now: () => 1_000,
    newId: () => `r${(seq += 1)}`,
  })
}

const link = (ruleIds: string[], extra: Record<string, number> = {}) => ({ ruleIds, ...extra })

describe('assertReplaces', () => {
  const rules = [
    { id: 'a', name: 'Doorbell' },
    { id: 'b', name: 'Person' },
    { id: 'c', name: 'Dog', replaces: link(['a']) },
  ]
  const refusal = (fn: () => void): NcReplacesRefusal | undefined => {
    try {
      fn()
    } catch (err) {
      return err instanceof NcReplacesRefusal ? err : undefined
    }
    return undefined
  }

  it('accepts a link to an existing other rule', () => {
    expect(() =>
      assertReplaces({ ownId: 'a', ownName: 'Doorbell', replaces: link(['b']), rules }),
    ).not.toThrow()
  })

  it('refuses a rule naming itself, by name', () => {
    const err = refusal(() =>
      assertReplaces({ ownId: 'a', ownName: 'Doorbell', replaces: link(['a']), rules }),
    )
    expect(err?.reason).toBe('self')
    expect(err?.message).toContain('Doorbell')
  })

  it('refuses an unknown rule id', () => {
    const err = refusal(() => assertReplaces({ ownName: 'New', replaces: link(['ghost']), rules }))
    expect(err?.reason).toBe('unknown')
    expect(err?.message).toContain('ghost')
  })

  it('refuses a direct loop and names both rules', () => {
    const err = refusal(() =>
      assertReplaces({
        ownId: 'b',
        ownName: 'Person',
        replaces: link(['a']),
        rules: [
          { id: 'a', name: 'Doorbell', replaces: link(['b']) },
          { id: 'b', name: 'Person' },
        ],
      }),
    )
    expect(err?.reason).toBe('loop')
    expect(err?.ruleNames).toEqual(['Person', 'Doorbell', 'Person'])
  })

  it('refuses a loop through another rule', () => {
    // c replaces a; making a replace c closes a -> c -> a.
    const err = refusal(() =>
      assertReplaces({ ownId: 'a', ownName: 'Doorbell', replaces: link(['c']), rules }),
    )
    expect(err?.reason).toBe('loop')
    expect(err?.message).toContain('Dog')
  })

  it('allows a chain', () => {
    expect(() =>
      assertReplaces({ ownId: 'b', ownName: 'Person', replaces: link(['c']), rules }),
    ).not.toThrow()
  })
})

describe('NcRuleStore.delete removes the rule from the links of others', () => {
  let store: NcRuleStore
  let world: InMemoryRecords
  beforeEach(() => {
    world = makeNcRecords()
    store = newStore(world)
  })

  it('drops one id and keeps the rest', async () => {
    const a = await store.create(input('Person'), 'u')
    const b = await store.create(input('Dog'), 'u')
    const w = await store.create(
      input('Bell', { replaces: link([a.id, b.id], { waitSec: 20 }) }),
      'u',
    )
    await store.delete(a.id)
    expect(store.get(w.id)?.replaces).toEqual({ ruleIds: [b.id], waitSec: 20 })
  })

  it('clears the block when the last covered rule goes', async () => {
    const a = await store.create(input('Person'), 'u')
    const w = await store.create(input('Bell', { replaces: link([a.id]) }), 'u')
    await store.delete(a.id)
    expect(store.get(w.id)?.replaces).toBeUndefined()
  })
})

describe('coverWinnersFor', () => {
  const base: NcRule = {
    ...NcRuleInputSchema.parse({
      name: 'Person',
      delivery: 'immediate',
      targets: [{ targetId: 'phone' }],
      conditions: { classes: ['person'] },
    }),
    id: 'p',
    createdBy: 'u',
    createdAt: 0,
    updatedAt: 0,
    disabledTargetIds: [],
  }
  const winner = (over: Partial<NcRule> = {}): NcRule => ({
    ...base,
    id: 'w',
    name: 'Bell',
    conditions: { devices: [104] },
    replaces: link(['p'], { waitSec: 20 }),
    ...over,
  })
  const ask = (
    rules: NcRule[],
    over: Partial<{ targetId: string; deviceId: number; priority: number }> = {},
  ) =>
    coverWinnersFor({ rule: base, rules, targetId: 'phone', deviceId: 104, priority: 3, ...over })

  it('names the winner with its times', () => {
    const [w] = ask([base, winner()])
    expect(w).toEqual({ ruleId: 'w', ruleName: 'Bell', waitMs: 20_000, silenceMs: 60_000 })
    expect(coverHoldMs(ask([base, winner()]))).toBe(20_000)
  })

  it('holds nothing without a link', () => {
    expect(ask([base, winner({ replaces: undefined })])).toEqual([])
  })

  it('holds nothing on a camera the winner does not cover', () => {
    expect(ask([base, winner()], { deviceId: 105 })).toEqual([])
  })

  it('holds nothing for a recipient the winner never addresses, or that opted out of it', () => {
    expect(ask([base, winner()], { targetId: 'tablet' })).toEqual([])
    expect(ask([base, winner({ disabledTargetIds: ['phone'] })])).toEqual([])
  })

  it('holds nothing for a disabled winner', () => {
    expect(ask([base, winner({ enabled: false })])).toEqual([])
  })

  it('never holds a critical row', () => {
    expect(ask([base, winner()], { priority: 5 })).toEqual([])
  })

  it('never holds an alarm rule', () => {
    const alarm: NcRule = { ...base, conditions: { systemEvent: { kinds: ['alarm-triggered'] } } }
    expect(
      coverWinnersFor({
        rule: alarm,
        rules: [alarm, winner()],
        targetId: 'phone',
        deviceId: 104,
        priority: 3,
      }),
    ).toEqual([])
  })

  it('two winners for one rule are both named', () => {
    const second = winner({ id: 'w2', name: 'Bell 2' })
    expect(ask([base, winner(), second]).map((w) => w.ruleId)).toEqual(['w', 'w2'])
  })
})

describe('who may name a rule (a non-admin only names rules they could edit)', () => {
  const rules = [
    { id: 'mine', name: 'Mine', ownerUserId: 'u1' },
    { id: 'theirs', name: 'Theirs', ownerUserId: 'u2' },
    { id: 'global', name: 'Global' },
  ]
  const messageOf = (fn: () => void): string | undefined => {
    try {
      fn()
    } catch (err) {
      return err instanceof Error ? err.message : undefined
    }
    return undefined
  }
  const save = (ids: string[], who: { userId: string; isAdmin: boolean }) =>
    messageOf(() =>
      assertReplaces({
        ownName: 'New',
        replaces: { ruleIds: ids },
        rules,
        ...(mayNameFor(who, rules) !== undefined ? { mayName: mayNameFor(who, rules) } : {}),
      }),
    )

  it('lets an admin name any rule', () => {
    expect(save(['theirs', 'global', 'mine'], { userId: 'root', isAdmin: true })).toBeUndefined()
  })
  it('lets a user name their own rule', () => {
    expect(save(['mine'], { userId: 'u1', isAdmin: false })).toBeUndefined()
  })
  it("refuses another user's rule and a global rule with the message of an unknown id", () => {
    const unknown = save(['ghost'], { userId: 'u1', isAdmin: false })
    expect(unknown).toContain('does not exist')
    expect(save(['theirs'], { userId: 'u1', isAdmin: false })).toBe(
      unknown?.replace('ghost', 'theirs'),
    )
    expect(save(['global'], { userId: 'u1', isAdmin: false })).toBe(
      unknown?.replace('ghost', 'global'),
    )
  })
})
