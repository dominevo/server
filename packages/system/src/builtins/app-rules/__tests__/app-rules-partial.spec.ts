/**
 * One kind or rule that cannot be read costs only itself (planning#1504): the others stay usable,
 * the source says how many are missing, and only an administrator is told which.
 */
import type { CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ADMIN, ANNA, draft, kind, rule, stub, world } from './door-world.js'

/** Readable but for its `rev`, as a later version or a damaged row could be. */
const broken = (id: string, ownerUserId: string | null) => rule(id, ownerUserId, { rev: -1 })
const SOURCE = { addonId: 'words' }

describe('a kind or a rule that cannot be read', () => {
  it('costs only itself in the list: counted for a person, named for an administrator', async () => {
    const { door, lines } = world({
      rules: [rule('r-anna', 'anna'), broken('r-new', 'anna'), broken('r-bob', 'bob')],
    })
    const mine = await door.list({ caller: ANNA })
    expect(mine.rules.map((r) => r.id)).toEqual(['r-anna'])
    expect(mine.sources).toEqual([{ ...SOURCE, status: 'partial', skipped: 1 }])
    const all = await door.list({ caller: ADMIN })
    expect(all.rules.map((r) => r.id)).toEqual(['r-anna'])
    expect(all.sources).toEqual([
      { ...SOURCE, status: 'partial', skipped: 2, skippedIds: ['r-new', 'r-bob'] },
    ])
    expect(lines('warn').some((line) => line.includes('r-new'))).toBe(true)
  })

  it('a rule the addon itself could not read is counted too', async () => {
    const { door } = world({
      provider: {
        listRules: async () => ({ rules: [rule('r-1', 'bob')], unreadable: [{ id: 'r-2' }] }),
      },
    })
    expect((await door.list({ caller: ADMIN })).sources).toEqual([
      { ...SOURCE, status: 'partial', skipped: 1, skippedIds: ['r-2'] },
    ])
  })

  it('an unreadable kind leaves the others offered, and its rules counted', async () => {
    const { door, rows } = world({
      kinds: [kind(), kind({ kindId: 'later', deviceFields: ['misspelt'] })],
      rules: [rule('r-anna', 'anna'), rule('r-later', 'anna', { kindId: 'later' })],
    })
    const { sources } = await door.listSources({ caller: ANNA })
    expect(sources).toMatchObject([{ ...SOURCE, status: 'partial', skipped: 1 }])
    expect(sources[0]?.kinds.map((k) => k.kindId)).toEqual(['study'])
    const mine = await door.list({ caller: ANNA })
    expect(mine.rules.map((r) => r.id)).toEqual(['r-anna'])
    expect(mine.sources).toEqual([{ ...SOURCE, status: 'partial', skipped: 2 }])
    expect(await door.save({ ...draft, caller: ANNA })).toMatchObject({ status: 'saved' })
    expect(await door.save({ ...draft, kindId: 'later', caller: ANNA })).toMatchObject({
      code: 'unknown-kind',
    })
    expect(rows.has('new-1')).toBe(true)
  })

  it('a rule that is stored and cannot be read is not called missing', async () => {
    const { door, calls } = world({ rules: [broken('r-new', 'anna'), broken('r-bob', 'bob')] })
    const ref = { ...SOURCE, id: 'r-new' }
    expect(await door.delete({ ...ref, caller: ANNA })).toMatchObject({ code: 'rule-unreadable' })
    expect(await door.delete({ ...ref, caller: ADMIN })).toMatchObject({ code: 'rule-unreadable' })
    expect(await door.delete({ ...ref, id: 'r-bob', caller: ANNA })).toEqual({
      status: 'not-found',
    })
    expect(calls).toEqual([])
  })

  it('a rule that may already be there and cannot be read stops a second one', async () => {
    const { door } = world({
      kinds: [kind({ cardinality: 'one-per-person' })],
      rules: [broken('r-anna', 'anna')],
    })
    expect(await door.save({ ...draft, caller: ANNA })).toMatchObject({ code: 'rule-unreadable' })
  })
})

describe('the sources a person is told of', () => {
  const without: CapCaller = { ...ANNA, features: [] }
  const ids = (sources: readonly { readonly addonId: string }[]) => sources.map((s) => s.addonId)

  it('are the same in both lists, and never one that offers them nothing', async () => {
    const more = [
      {
        addonId: 'house',
        provider: { ...stub(), listKinds: async () => [kind({ level: 'admin' })] },
      },
      {
        addonId: 'house-later',
        provider: { ...stub(), listKinds: async () => [kind({ level: 'admin', kindId: '' })] },
      },
      { addonId: 'off', provider: null },
    ]
    for (const [caller, expected] of [
      [ANNA, ['words', 'off']],
      [without, ['off']],
      [ADMIN, ['words', 'house', 'house-later', 'off']],
    ] as const) {
      const { door } = world({ more })
      expect(ids((await door.listSources({ caller })).sources)).toEqual(expected)
      expect(ids((await door.list({ caller })).sources)).toEqual(expected)
    }
  })
})
