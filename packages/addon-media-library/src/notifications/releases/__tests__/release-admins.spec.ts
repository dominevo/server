/** The kinds that only an administrator may have: asked when offered, when saved and when sent. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ReleaseKind } from '../record-kinds.js'
import { kindIdOf } from '../release-kinds.js'
import {
  account,
  member,
  MIN,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const ADMIN_KINDS: readonly ReleaseKind[] = ['missing', 'problems']
const NOT_ADMIN = member('ann')
const DAY = 24 * 60 * MIN
const ONLY = 'Sends nothing: it is only for administrators.'
const DUE = W0 + DAY + MIN
const LAST_READ = 6
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

const kindIds = async (): Promise<readonly string[]> =>
  (await w.made().source.listKinds({ ownerUserId: 'ann' })).map((k) => k.kindId)
const ruleOf = async (id: string) =>
  (await w.made().source.listRules({ ownerUserId: 'ann' })).rules.find((r) => r.id === id)

/** Something to tell by both kinds on the evening `DUE`. */
async function trouble(): Promise<void> {
  await w.answers(1, 'North Harbour', { '1x1': '2026-06-05' })
  const disk = { root: '/films', freeBytes: 1e9, totalBytes: 1e12 }
  w.health = () => ({ problems: [], disks: [disk] })
}

describe('a person who is not an administrator', () => {
  it('is offered neither the kinds nor their rules', async () => {
    w.accounts = [NOT_ADMIN]
    const kinds = await kindIds()
    expect(kinds).toContain('releases-week')
    for (const kind of ADMIN_KINDS) {
      expect(kinds).not.toContain(kindIdOf(kind))
      expect(await ruleOf(`release-${kind}:ann`)).toBeUndefined()
    }
  })

  it.each(ADMIN_KINDS)('cannot save or switch on "%s"', async (kind) => {
    const id = await w.save(kind, 'ann')
    const { source } = w.made()
    expect(await source.setRuleEnabled({ id, enabled: false })).toMatchObject({ status: 'saved' })
    w.accounts = [NOT_ADMIN]
    const refused = { status: 'refused', code: 'admins-only', message: ONLY }
    expect(await source.setRuleEnabled({ id, enabled: true })).toEqual(refused)
    const rule = await ruleOf(id)
    const save = { kindId: kindIdOf(kind), id, ownerUserId: 'ann', name: '', enabled: true }
    expect(await source.saveRule({ ...save, config: rule?.config ?? {} })).toEqual(refused)
    expect(await ruleOf(id)).toMatchObject({ enabled: false })
  })
})

describe('a person who is not an administrator any more', () => {
  it.each(ADMIN_KINDS)('is sent nothing by "%s", and the rule says why', async (kind) => {
    const id = await w.save(kind, 'ann')
    await trouble()
    w.accounts = [NOT_ADMIN]
    await w.tickAt(DUE)
    await w.tickAt(DUE + 10 * MIN)
    expect(w.raised).toEqual([])
    expect(w.said('not an administrator any more')).toBe(1)
    expect(await kindIds()).toContain(kindIdOf(kind))
    expect(await ruleOf(id)).toMatchObject({ enabled: true, summary: ONLY })
    const { source } = w.made()
    expect(await source.setRuleEnabled({ id, enabled: false })).toMatchObject({
      status: 'saved',
      rule: { enabled: false, summary: ONLY },
    })
    expect(await source.deleteRule({ id })).toEqual({ status: 'done' })
    expect(await kindIds()).not.toContain(kindIdOf(kind))
  })

  it.each([
    ['their own', 'ann'],
    ['a shared', undefined],
    ['another administrator’s', 'ben'],
  ])('is asked again right before %s phone', async (_whose, owner) => {
    w.phones = [owner === undefined ? { id: 'phone' } : { id: 'phone', owner }]
    for (const kind of ADMIN_KINDS) await w.save(kind, 'ann', { targetIds: ['phone'] })
    await trouble()
    let reads = 0
    w.beforePhones = () => {
      reads += 1
      w.accounts = [member('ann'), account('ben')]
    }
    await w.tickAt(DUE)
    expect(reads).toBeGreaterThan(0)
    expect(w.raised).toEqual([])
  })

  it.each(ADMIN_KINDS)('is asked again right before the phone of another: "%s"', async (kind) => {
    w.phones = [{ id: 'phone', owner: 'ben' }]
    await w.save(kind, 'ann', { targetIds: ['phone'] })
    await trouble()
    let reads = 0
    w.beforePhones = () => {
      reads += 1
      // The last read before the send: the one of the phone itself.
      if (reads === LAST_READ) w.accounts = [member('ann'), account('ben')]
    }
    await w.tickAt(DUE)
    expect(reads).toBe(LAST_READ)
    expect(w.raised).toEqual([])
  })

  it('is sent it again once an administrator again', async () => {
    await w.save('problems', 'ann')
    await trouble()
    w.accounts = [NOT_ADMIN]
    await w.tickAt(DUE)
    w.accounts = [account('ann')]
    await w.tickAt(DUE + DAY)
    expect(w.raised).toHaveLength(1)
  })
})

it.each(
  ADMIN_KINDS,
)('"%s" never goes to the phone of somebody else who is not one', async (kind) => {
  w.phones = [{ id: 'ann-phone', owner: 'ann' }, { id: 'ben-phone', owner: 'ben' }, { id: 'hall' }]
  await w.save(kind, 'ann', { targetIds: ['ann-phone', 'ben-phone', 'hall'] })
  await trouble()
  w.accounts = [account('ann'), member('ben')]
  await w.tickAt(DUE)
  const sentTo = w.raised.map((r) => JSON.stringify(r.recipients)).join(' ')
  expect(w.raised).toHaveLength(2)
  expect(sentTo).toContain('ann-phone')
  expect(sentTo).toContain('hall')
})

it('a disabled administrator is none: not for the kinds, the rule, or their phone', async () => {
  for (const kind of ADMIN_KINDS) await w.save(kind, 'ann', { targetIds: ['ben-phone'] })
  await trouble()
  w.accounts = [account('ann'), account('ben', { disabled: true })]
  await w.tickAt(DUE)
  expect(w.raised).toEqual([])
  const { source } = w.made()
  const offered = (await source.listKinds({ ownerUserId: 'ben' })).map((k) => k.kindId)
  for (const kind of ADMIN_KINDS) expect(offered).not.toContain(kindIdOf(kind))
  w.accounts = [account('ann', { disabled: true }), account('ben')]
  await w.tickAt(DUE + DAY)
  expect(w.raised).toEqual([])
})

describe('while the accounts cannot be read', () => {
  beforeEach(async () => {
    await w.save('week', 'ann')
    await w.save('problems', 'ann')
    w.beforeAccounts = () => {
      throw new Error('the accounts cannot be read')
    }
  })

  it('the kinds and the rules are still listed, and nothing false is said', async () => {
    const kinds = await kindIds()
    expect(kinds).toContain('releases-week')
    expect(kinds).toContain('library-problems')
    expect(kinds).not.toContain('releases-missing')
    expect(await ruleOf('release-week:ann')).toBeDefined()
    expect((await ruleOf('release-problems:ann'))?.summary).toBe('Every day at 19:00')
    const all = await w.made().source.listRules({})
    expect(all.rules.map((r) => r.id)).toContain('release-week:ann')
  })

  it('a rule can be switched off, by its switch and by its form, but not on', async () => {
    const { source } = w.made()
    const id = 'release-problems:ann'
    const config = (await ruleOf(id))?.config ?? {}
    const form = { kindId: 'library-problems', id, ownerUserId: 'ann', name: '', config }
    expect(await source.saveRule({ ...form, enabled: false })).toMatchObject({ status: 'saved' })
    const refused = { status: 'refused', code: 'admins-unread' }
    expect(await source.saveRule({ ...form, enabled: true })).toMatchObject(refused)
    expect(await source.setRuleEnabled({ id, enabled: true })).toMatchObject(refused)
    expect(await source.setRuleEnabled({ id, enabled: false })).toMatchObject({ status: 'saved' })
  })
})
