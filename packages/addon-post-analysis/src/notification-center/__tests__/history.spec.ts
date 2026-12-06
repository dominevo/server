/**
 * Delivery-history tests — history is a read-only VIEW over the durable
 * outbox (single source of truth; no second write path). Covers
 * `NcOutbox.queryHistory` (filters: ruleId / deviceId / status / since..until,
 * newest-first ordering, empty results, limit bound) and the guarantee that a
 * TERMINAL outbox transition (sent / dead) produces exactly one queryable
 * history row. Fake store + fake clock.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { toStoreQuery } from '../own-history.js'
import { type NcDeliverResult, NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'

function makeInput(overrides: Partial<NcOutboxEnqueueInput> = {}): NcOutboxEnqueueInput {
  const deviceId = overrides.deviceId ?? 104
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    ...overrides,
    payload: {
      ruleName: 'person rule',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'person',
        label: 'Alice',
        confidence: 0.9,
        zones: ['gate'],
        timestamp: 1_000,
      },
      ...overrides.payload,
    },
  }
}

interface Harness {
  readonly world: InMemoryRecords
  readonly outbox: NcOutbox
  setNow(ts: number): void
  setResult(result: NcDeliverResult): void
}

function makeHarness(): Harness {
  const world = makeNcRecords()
  let now = 100_000
  let result: NcDeliverResult = { ok: true }
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => result,
    now: () => now,
    maxAttempts: 1,
  })
  return {
    world,
    outbox,
    setNow: (ts) => {
      now = ts
    },
    setResult: (r) => {
      result = r
    },
  }
}

describe('NcOutbox.queryHistory (delivery history view)', () => {
  let h: Harness

  beforeEach(async () => {
    h = makeHarness()
  })

  it('returns an empty page when nothing has fired', async () => {
    expect(await h.outbox.queryHistory({ limit: 100 })).toEqual([])
  })

  it('surfaces a pending row (view spans every lifecycle state)', async () => {
    await h.outbox.enqueue([makeInput()])
    const rows = await h.outbox.queryHistory({ limit: 100 })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('pending')
    expect(rows[0]!.payload.ruleName).toBe('person rule')
    expect(rows[0]!.payload.subject.label).toBe('Alice')
  })

  it('a terminal SENT transition yields exactly one queryable row', async () => {
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce() // → sent
    const rows = await h.outbox.queryHistory({ limit: 100 })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('sent')
    // A re-query does not duplicate — single source of truth.
    expect(await h.outbox.queryHistory({ limit: 100 })).toHaveLength(1)
  })

  it('a terminal DEAD transition yields exactly one row carrying the error', async () => {
    h.setResult({ ok: false, error: 'target deleted', permanent: true })
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce() // → dead
    const rows = await h.outbox.queryHistory({ limit: 100 })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('dead')
    expect(rows[0]!.lastError).toBe('target deleted')
  })

  it('orders newest-first by fire time', async () => {
    h.setNow(100_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-old', trackId: 'a' })])
    h.setNow(200_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-new', trackId: 'b' })])
    const rows = await h.outbox.queryHistory({ limit: 100 })
    expect(rows.map((r) => r.ruleId)).toEqual(['r-new', 'r-old'])
  })

  it('filters by ruleId', async () => {
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', trackId: 'a' })])
    await h.outbox.enqueue([makeInput({ ruleId: 'r-b', trackId: 'b' })])
    const rows = await h.outbox.queryHistory({ ruleId: 'r-b', limit: 100 })
    expect(rows.map((r) => r.ruleId)).toEqual(['r-b'])
  })

  it('filters by deviceId', async () => {
    await h.outbox.enqueue([makeInput({ trackId: 'a', deviceId: 104 })])
    await h.outbox.enqueue([makeInput({ trackId: 'b', deviceId: 102 })])
    const rows = await h.outbox.queryHistory({ deviceId: 102, limit: 100 })
    expect(rows.map((r) => r.deviceId)).toEqual([102])
  })

  it('filters by status', async () => {
    await h.outbox.enqueue([makeInput({ ruleId: 'sent-rule', trackId: 'a' })])
    await h.outbox.drainOnce() // → sent
    await h.outbox.enqueue([makeInput({ ruleId: 'pending-rule', trackId: 'b' })])
    const sent = await h.outbox.queryHistory({ status: 'sent', limit: 100 })
    expect(sent.map((r) => r.ruleId)).toEqual(['sent-rule'])
    const pending = await h.outbox.queryHistory({
      status: 'pending',
      limit: 100,
    })
    expect(pending.map((r) => r.ruleId)).toEqual(['pending-rule'])
  })

  it('filters by the since..until fire-time window', async () => {
    h.setNow(100_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'early', trackId: 'a' })])
    h.setNow(200_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'mid', trackId: 'b' })])
    h.setNow(300_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'late', trackId: 'c' })])
    const rows = await h.outbox.queryHistory({
      since: 150_000,
      until: 250_000,
      limit: 100,
    })
    expect(rows.map((r) => r.ruleId)).toEqual(['mid'])
  })

  it('combines rule, camera, status and the window as one AND over the whole table', async () => {
    h.setNow(100_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', deviceId: 102, trackId: 'old' })])
    h.setNow(200_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', deviceId: 102, trackId: 'hit' })])
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', deviceId: 104, trackId: 'cam' })])
    await h.outbox.enqueue([makeInput({ ruleId: 'r-b', deviceId: 102, trackId: 'rule' })])
    const rows = await h.outbox.queryHistory({
      ruleId: 'r-a',
      deviceId: 102,
      status: 'pending',
      since: 150_000,
      limit: 100,
    })
    expect(rows.map((r) => r.trackId)).toEqual(['hit'])
  })

  it('an own-history batch reaches the store with its window and every filter value', async () => {
    h.setNow(100_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', trackId: 'old' })])
    h.setNow(200_000)
    await h.outbox.enqueue([makeInput({ ruleId: 'r-a', trackId: 'a-new' })])
    await h.outbox.enqueue([makeInput({ ruleId: 'r-b', trackId: 'b-new' })])
    await h.outbox.enqueue([makeInput({ ruleId: 'r-c', trackId: 'c-new' })])
    const rows = await h.outbox.queryHistory(
      toStoreQuery({ ruleIds: ['r-a', 'r-b'], since: 150_000, limit: 100 }),
    )
    expect(rows.map((r) => r.trackId).sort()).toEqual(['a-new', 'b-new'])
    expect(toStoreQuery({ since: 7, until: 9, limit: 3 })).toEqual({ since: 7, until: 9, limit: 3 })
  })

  it('bounds the page to the limit (newest kept)', async () => {
    for (let i = 0; i < 5; i += 1) {
      h.setNow(100_000 + i * 1_000)
      await h.outbox.enqueue([makeInput({ ruleId: `r-${i}`, trackId: `t-${i}` })])
    }
    const rows = await h.outbox.queryHistory({ limit: 2 })
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.ruleId)).toEqual(['r-4', 'r-3'])
  })
})

describe('NcOutbox.queryHistory with a set of values per filter', () => {
  let h: Harness
  beforeEach(() => {
    h = makeHarness()
  })

  async function seed(
    n: number,
    over: (i: number) => Partial<NcOutboxEnqueueInput>,
    at: (i: number) => number,
  ) {
    for (let i = 0; i < n; i += 1) {
      h.setNow(at(i))
      await h.outbox.enqueue([makeInput({ trackId: `t-${i}`, recordId: `e-${i}`, ...over(i) })])
    }
  }

  it('asks the rule x camera x status product and keeps only matches, newest first', async () => {
    const rules = ['r-a', 'r-b', 'r-c']
    const cams = [101, 102, 103]
    await seed(
      9,
      (i) => ({ ruleId: rules[i % 3], deviceId: cams[Math.floor(i / 3)] }),
      (i) => 100_000 + i * 1_000,
    )
    const rows = await h.outbox.queryHistory({
      ruleId: ['r-a', 'r-b'],
      deviceId: [101, 103],
      status: ['pending', 'sent'],
      limit: 100,
    })
    expect(rows.map((r) => `${r.ruleId}/${r.deviceId}`)).toEqual([
      'r-b/103',
      'r-a/103',
      'r-b/101',
      'r-a/101',
    ])
  })

  it('pages across two pages with no gap and no duplicate', async () => {
    await seed(
      10,
      (i) => ({ ruleId: i % 2 === 0 ? 'r-a' : 'r-b' }),
      (i) => 100_000 + i * 1_000,
    )
    const q = { ruleId: ['r-a', 'r-b'], limit: 4 }
    const first = await h.outbox.queryHistory(q)
    const last = first[first.length - 1]
    expect(last).toBeDefined()
    const second = await h.outbox.queryHistory({ ...q, until: (last?.createdAt ?? 0) - 1 })
    const ids = [...first, ...second].map((r) => r.trackId)
    expect(ids).toEqual(['t-9', 't-8', 't-7', 't-6', 't-5', 't-4', 't-3', 't-2'])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('orders same-millisecond ties by id, newest id first, across sub-queries', async () => {
    await seed(
      4,
      (i) => ({ ruleId: i % 2 === 0 ? 'r-a' : 'r-b' }),
      () => 100_000,
    )
    const rows = await h.outbox.queryHistory({ ruleId: ['r-a', 'r-b'], limit: 100 })
    const ids = rows.map((r) => r.id)
    expect(ids).toHaveLength(4)
    expect(ids).toEqual([...ids].sort().reverse())
  })

  it('keeps the newest overall when one sub-query alone fills the limit', async () => {
    // r-a holds the five newest rows, r-b one older row: limit 3 must come
    // wholly from r-a, and r-b's row must not displace any of them.
    await seed(
      6,
      (i) => ({ ruleId: i === 0 ? 'r-b' : 'r-a' }),
      (i) => 100_000 + i * 1_000,
    )
    const rows = await h.outbox.queryHistory({ ruleId: ['r-a', 'r-b'], limit: 3 })
    expect(rows.map((r) => r.trackId)).toEqual(['t-5', 't-4', 't-3'])
  })

  it('throws, instead of answering an empty page, when the store fails', async () => {
    const failing = new NcOutbox({
      records: withNcFaults(h.world, { read: () => 'store down' }).records,
      logger: makeSilentLogger(),
      deliver: async () => ({ ok: true }),
      now: () => 0,
      maxAttempts: 1,
    })
    await expect(failing.queryHistory({ ruleId: ['a', 'b'], limit: 10 })).rejects.toThrow(
      'store down',
    )
  })

  it('refuses more combinations than the cap instead of answering empty', async () => {
    await expect(
      h.outbox.queryHistory({
        ruleId: Array.from({ length: 11 }, (_, i) => `r${i}`),
        deviceId: Array.from({ length: 10 }, (_, i) => i),
        limit: 10,
      }),
    ).rejects.toThrow(/combinations/)
  })
})

describe('NcOutbox.holdsDeliveredNotification (#315)', () => {
  const TTL = 24 * 60 * 60_000

  it('holds a track whose notification was SENT inside the TTL', async () => {
    const h = makeHarness()
    await h.outbox.enqueue([makeInput({ deviceId: 615, trackId: 'dog-1' })])
    await h.outbox.drainOnce()
    h.setNow(100_000 + TTL - 1)
    expect(await h.outbox.holdsDeliveredNotification(615, 'dog-1', TTL)).toBe(true)
  })

  it('releases it once the TTL has run out', async () => {
    const h = makeHarness()
    await h.outbox.enqueue([makeInput({ deviceId: 615, trackId: 'dog-1' })])
    await h.outbox.drainOnce()
    h.setNow(100_000 + TTL + 1)
    expect(await h.outbox.holdsDeliveredNotification(615, 'dog-1', TTL)).toBe(false)
  })

  it('does not hold a track that was never notified, or another device', async () => {
    const h = makeHarness()
    await h.outbox.enqueue([makeInput({ deviceId: 615, trackId: 'dog-1' })])
    await h.outbox.drainOnce()
    expect(await h.outbox.holdsDeliveredNotification(615, 'cat-9', TTL)).toBe(false)
    expect(await h.outbox.holdsDeliveredNotification(616, 'dog-1', TTL)).toBe(false)
  })

  it('holds a track whose notification is still pending delivery', async () => {
    const h = makeHarness()
    await h.outbox.enqueue([makeInput({ deviceId: 615, trackId: 'dog-1' })])
    expect(await h.outbox.holdsDeliveredNotification(615, 'dog-1', TTL)).toBe(true)
  })

  it('does not hold a DEAD row — nothing was delivered', async () => {
    const h = makeHarness()
    h.setResult({ ok: false, error: 'gone', permanent: true })
    await h.outbox.enqueue([makeInput({ deviceId: 615, trackId: 'dog-1' })])
    await h.outbox.drainOnce()
    expect(await h.outbox.holdsDeliveredNotification(615, 'dog-1', TTL)).toBe(false)
  })
})
