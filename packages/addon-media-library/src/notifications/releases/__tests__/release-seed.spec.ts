/** The release kinds an administrator starts with: once, on their own phones, and never again. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RELEASE_KINDS, type ReleaseKind, releaseRecordKinds } from '../record-kinds.js'
import { kindIdOf } from '../release-kinds.js'
import { ReleaseRuleStore, ReleaseRuleUnreadableError } from '../release-store.js'
import {
  account,
  member,
  MIN,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const DAY = 24 * 60 * MIN
const EVERY: readonly ReleaseKind[] = [
  'tomorrow',
  'week',
  'news',
  'announced',
  'dated',
  'unwatched',
  'missing',
  'problems',
]
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
  w.accounts = [account('ann')]
})
afterEach(() => w.close())

/** As many looks as it takes: what was seen once is looked at again. */
async function looks(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) await w.look()
}
const savedOf = async (userId: string) =>
  (await w.made().source.listRules({ ownerUserId: userId })).rules.filter((r) => r.rev > 0)
const ruleOf = async (kind: ReleaseKind, userId = 'ann') =>
  (await savedOf(userId)).find((r) => r.id === `release-${kind}:${userId}`)
const onOf = async (userId: string): Promise<readonly string[]> =>
  (await savedOf(userId)).filter((r) => r.enabled).map((r) => r.kindId)
const failing = (what: string) => (): never => {
  throw new Error(`${what} cannot be read`)
}

describe('an administrator who never touched them', () => {
  it('has every one on, at their usual time, on every phone of their own with the app', async () => {
    w.phones = [
      { id: 'ann-phone', owner: 'ann' },
      { id: 'ann-tablet', owner: 'ann' },
      { id: 'ann-chat', owner: 'ann', kind: 'chat' },
      { id: 'ann-off', owner: 'ann', enabled: false },
      { id: 'ben-phone', owner: 'ben' },
      { id: 'hall' },
    ]
    await looks()
    expect(await onOf('ann')).toEqual(EVERY.map(kindIdOf))
    const offered = (await w.made().source.listKinds({ ownerUserId: 'ann' })).filter(({ kindId }) =>
      EVERY.map(kindIdOf).includes(kindId),
    )
    for (const { kindId, defaults } of offered) {
      const rule = (await savedOf('ann')).find((r) => r.kindId === kindId)
      expect(rule?.config).toEqual({ ...defaults, targetIds: ['ann-phone', 'ann-tablet'] })
    }
    expect(await savedOf('ben')).toEqual([])
  })

  it('writes nothing more at the looks after, nor after a restart', async () => {
    await looks()
    const before = await savedOf('ann')
    w.now += DAY
    w.made()
    await looks()
    expect(await savedOf('ann')).toEqual(before)
  })
})

it.each(['member', 'disabled'])('a %s is not given anything', async (who) => {
  w.accounts = [who === 'member' ? member('ann') : account('ann', { disabled: true })]
  await looks()
  expect(await savedOf('ann')).toEqual([])
})

describe('a choice that was made stays', () => {
  it('switched off before: that one is left alone, the others are given', async () => {
    const id = 'release-week:ann'
    await w.made().source.setRuleEnabled({ id, enabled: false })
    const chosen = await ruleOf('week')
    await looks()
    expect(await ruleOf('week')).toEqual(chosen)
    expect(await onOf('ann')).toEqual(EVERY.filter((k) => k !== 'week').map(kindIdOf))
  })

  it('saved on another place: not moved to the phones', async () => {
    w.phones = [{ id: 'ann-phone', owner: 'ann' }, { id: 'hall' }]
    await w.save('news', 'ann', { targetIds: ['hall'], hour: 8 })
    const chosen = await ruleOf('news')
    await looks()
    expect(await ruleOf('news')).toEqual(chosen)
  })

  it('deleted from this version on, before or after it was given: not given again', async () => {
    const { source } = w.made()
    await source.setRuleEnabled({ id: 'release-week:ann', enabled: false })
    await source.deleteRule({ id: 'release-week:ann' })
    await looks()
    await source.deleteRule({ id: 'release-news:ann' })
    w.made()
    await looks()
    expect(await onOf('ann')).toEqual(
      EVERY.filter((k) => k !== 'week' && k !== 'news').map(kindIdOf),
    )
  })

  it('switched off after it was given, with a new phone since: stays off, and the others stay where they were', async () => {
    await looks()
    await w.made().source.setRuleEnabled({ id: 'release-missing:ann', enabled: false })
    w.phones = [{ id: 'ann-new', owner: 'ann' }]
    w.made()
    await looks()
    expect(await ruleOf('missing')).toMatchObject({ enabled: false })
    expect((await ruleOf('week'))?.config['targetIds']).toEqual(['ann-phone'])
  })
})

it('without a phone of their own: given when the first one appears, once', async () => {
  w.phones = [{ id: 'hall' }, { id: 'ben-phone', owner: 'ben' }]
  await looks()
  expect(await savedOf('ann')).toEqual([])
  w.phones = [...w.phones, { id: 'ann-phone', owner: 'ann' }]
  w.made()
  await looks()
  expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
  w.phones = [...w.phones, { id: 'ann-second', owner: 'ann' }]
  await looks()
  expect((await ruleOf('week'))?.config['targetIds']).toEqual(['ann-phone'])
})

it('one who becomes an administrator later is given them once, whatever happens to the role after', async () => {
  w.accounts = [member('ann')]
  await w.save('tomorrow', 'ann', { hour: 7 })
  const own = await ruleOf('tomorrow')
  await looks()
  expect(await savedOf('ann')).toHaveLength(1)
  w.accounts = [account('ann')]
  await looks()
  expect(await savedOf('ann')).toHaveLength(RELEASE_KINDS.length)
  expect(await ruleOf('tomorrow')).toEqual(own)

  await w.made().source.deleteRule({ id: 'release-problems:ann' })
  w.accounts = [member('ann')]
  await looks()
  w.accounts = [account('ann')]
  await looks()
  expect(await ruleOf('problems')).toBeUndefined()
})

it('one who loses the role is sent only what anybody may have', async () => {
  await looks()
  w.accounts = [member('ann')]
  await w.answers(1, 'North Harbour', { '1x1': '2026-06-05', '1x2': '2026-06-09' })
  const disk = { root: '/films', freeBytes: 1e9, totalBytes: 1e12 }
  w.health = () => ({ disks: [disk] })
  await w.tickAt(W0 + DAY + MIN)
  expect(w.raised.map((r) => r.title)).toEqual([
    'Tomorrow (Tue, Jun 9): North Harbour',
    'Next 7 days: North Harbour',
  ])
})

describe('what cannot be read is neither "no phone" nor "no choice"', () => {
  it.each([
    'beforeAccounts',
    'beforePhones',
  ] as const)('%s: nothing is written, and it is tried again', async (read) => {
    const works = w[read]
    w[read] = failing('it')
    await looks()
    expect(await savedOf('ann')).toEqual([])
    expect(w.said('asked again')).toBe(1)
    w[read] = works
    await looks()
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
  })

  it('a holder of phones that is down: nothing is written, it is said once, and tried again', async () => {
    w.downHolders = ['other-phones']
    await looks()
    expect(await savedOf('ann')).toEqual([])
    expect(w.said('other-phones')).toBe(1)
    w.downHolders = []
    await looks()
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
  })

  it('an addon that holds no phone and stays down keeps nobody waiting', async () => {
    w.downOthers = ['chat-messages']
    await looks()
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
  })

  it('a library that cannot be looked at: the problems are given once it can', async () => {
    const works = w.health
    w.health = failing('the library')
    await looks()
    expect(await onOf('ann')).toEqual(EVERY.filter((k) => k !== 'problems').map(kindIdOf))
    w.health = works
    await looks()
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
  })

  it('a phone that is missing from one look is not left out', async () => {
    const both = [
      { id: 'ann-phone', owner: 'ann' },
      { id: 'ann-tablet', owner: 'ann' },
    ]
    w.phones = both.slice(0, 1)
    await w.look()
    w.phones = both
    await looks()
    expect((await ruleOf('week'))?.config['targetIds']).toEqual(['ann-phone', 'ann-tablet'])
  })

  it('a stored rule that cannot be read is not written over, and the others are given', async () => {
    const rows = w.records.kind(releaseRecordKinds['release-rules'])
    const read = rows.get.bind(rows)
    rows.get = async (id) => {
      if (id === 'release-week:ann') throw new ReleaseRuleUnreadableError(id)
      return read(id)
    }
    await looks()
    expect((await onOf('ann')).includes('releases-week')).toBe(false)
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length - 1)
  })
})

it('what somebody saved while the look was under way is not written over', async () => {
  const store = new ReleaseRuleStore(
    w.records.kind(releaseRecordKinds['release-rules']),
    () => w.now,
  )
  // Saved after the look had read that there is no rule.
  await w.save('week', 'ann', { targetIds: ['ann-tablet'] })
  expect(await store.seed({ kind: 'week', ownerUserId: 'ann' }, ['ann-phone'])).toBe(false)
  expect((await ruleOf('week'))?.config).toMatchObject({ targetIds: ['ann-tablet'] })
})

it('a removed person leaves nothing behind, and is not given anything while the account is still listed', async () => {
  await looks()
  await w.made().source.removeUser({ userId: 'ann' })
  await looks()
  expect(await savedOf('ann')).toEqual([])
  expect(
    (await w.records.kind(releaseRecordKinds['release-seeded']).query({ order: 'id', limit: 50 }))
      .records,
  ).toEqual([])
})

describe('the first messages', () => {
  it('tell nothing of before: no old news, nothing that was out already, no title left long ago', async () => {
    await w.answers(1, 'North Harbour', { '1x1': '2026-05-01' })
    await w.tickAt(W0 - 3 * DAY)
    await w.answers(1, 'North Harbour', { '1x1': '2026-05-01', '2x1': '2026-09-01' })
    await w.tickAt(W0 - 3 * DAY + MIN)
    await w.files('old', 20, null, W0 - 90 * DAY)
    await w.watch('ann', 'old', W0 - 80 * DAY, false)
    w.now = W0 - 2 * DAY
    await looks()
    expect(await onOf('ann')).toHaveLength(RELEASE_KINDS.length)
    for (let day = -2; day <= 7; day += 1) await w.tickAt(W0 + day * DAY + MIN)
    expect(w.raised.map((r) => r.title)).toEqual([])
  })

  it('tell no problem of before, not after a week either, and one that comes or comes back', async () => {
    const series = { kind: 'source', source: 'series' } as const
    const disk = { root: '/films', freeBytes: 1e9, totalBytes: 1e12 }
    const away = { kind: 'folder', root: '/shows', why: 'gone' } as const
    w.health = () => ({ problems: [series], disks: [disk], unknown: ['/shows'] })
    await looks()
    w.health = () => ({ problems: [series, away], disks: [disk] })
    for (const day of [0, 1, 7, 8]) await w.tickAt(W0 + day * DAY + MIN)
    expect(w.raised).toEqual([])
    w.health = () => ({ problems: [{ kind: 'source', source: 'movies' }], disks: [disk] })
    await w.tickAt(W0 + 9 * DAY + MIN)
    await w.tickAt(W0 + 9 * DAY + 7 * MIN)
    w.health = () => ({ problems: [series], disks: [disk] })
    await w.tickAt(W0 + 10 * DAY + MIN)
    await w.tickAt(W0 + 10 * DAY + 7 * MIN)
    expect(w.raised.map((r) => r.body)).toEqual([
      'The source of the movies does not answer',
      'The source of the series does not answer',
    ])
  })

  it('tell what comes after: a title that reaches its days, a new date', async () => {
    await w.files('late', 20, null, W0 - 12 * DAY)
    await w.watch('ann', 'late', W0 - 11 * DAY, false)
    await w.answers(1, 'North Harbour', { '1x1': '2026-05-01' })
    w.now = W0 - DAY
    await w.made().releases.tick()
    await looks()
    w.now = W0 + DAY
    await w.answers(1, 'North Harbour', { '1x1': '2026-05-01', '2x1': '2026-09-01' })
    for (let day = 1; day <= 5; day += 1) await w.tickAt(W0 + day * DAY + MIN)
    const titles = w.raised.map((r) => r.title).join('\n')
    expect(titles).toContain('North Harbour')
    expect(titles).toContain('late')
  })

  it('a reminder switched on by hand names what waits already, also after it was given', async () => {
    await w.files('old', 20, null, W0 - 90 * DAY)
    await w.watch('ann', 'old', W0 - 80 * DAY, false)
    await looks()
    const { source } = w.made()
    await source.setRuleEnabled({ id: 'release-unwatched:ann', enabled: false })
    await source.setRuleEnabled({ id: 'release-unwatched:ann', enabled: true })
    await w.tickAt(W0 + 5 * DAY + MIN)
    expect(w.raised.map((r) => r.title).join('\n')).toContain('old')
  })
})
