/**
 * planning#1263: a delivery deleted by its recipient stays deleted across a restart. The boot
 * reconcile replays the persisted events since the watermark and `enqueue` UPSERTS, so without
 * a durable tombstone the replay would insert the row again and the person would be notified
 * again. Disarm: make `deleteEntry` remove the row (no tombstone) -> every restart case fails;
 * stop `pruneBefore` collecting tombstones -> the prune case fails.
 */
import { describe, expect, it } from 'vitest'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const T0 = 1_000_000
const DAY = 24 * 3600_000

function input(trackId = 't1'): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: `ev-${trackId}`,
    trackId,
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId,
        eventId: `ev-${trackId}`,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

function boot(
  world: ReturnType<typeof makeNcRecords>,
  clock: { now: number },
  over: Partial<ConstructorParameters<typeof NcOutbox>[0]> = {},
): NcOutbox {
  return new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: false, error: 'later', permanent: false }),
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
    ...over,
  })
}

describe('a deleted delivery across a restart', () => {
  it('is not re-enqueued by the replay, with the horizon loaded or still cold', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    expect(await first.deleteEntry(id)).toBe(true)

    for (const loaded of [true, false]) {
      const restarted = boot(world, clock)
      if (loaded) await restarted.load()
      expect((await restarted.enqueue([input()])).inserted).toBe(0)
      expect(restarted.pendingCount()).toBe(0)
      expect(await restarted.getEntry(id)).toBeNull()
    }
  })

  it('leaves no entry in history, last-run or pending reads', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    await first.deleteEntry(id)
    const restarted = boot(world, clock)
    await restarted.load()
    expect(restarted.pendingCount()).toBe(0)
    expect(restarted.hasEntry(id)).toBe(true)
    expect(await restarted.tryQueryRecentPersisted(0)).toEqual([])
  })

  it('the tombstone is collected at the dedup horizon, after which the id is free again', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    await first.deleteEntry(id)
    expect(ncTable(world, 'outbox').has(id)).toBe(true)
    expect(await first.pruneBefore(T0 - 1)).toBe(0)
    expect(await first.pruneBefore(T0 + 8 * DAY)).toBe(1)
    expect(ncTable(world, 'outbox').has(id)).toBe(false)
  })
})

/** Three live rows (old) and five deleted ones (newer), in one store. */
async function seeded() {
  const world = makeNcRecords()
  const clock = { now: T0 }
  const warns: string[] = []
  const logger = { ...makeSilentLogger(), warn: (m: string) => void warns.push(m) }
  const outbox = boot(world, clock, { logger })
  await outbox.enqueue(['a', 'b', 'c'].map((t) => input(t)))
  clock.now = T0 + 1_000
  await outbox.enqueue(['d', 'e', 'f', 'g', 'h'].map((t) => input(t)))
  for (const e of outbox.pendingEntries().filter((x) => x.createdAt === T0 + 1_000)) {
    await outbox.deleteEntry(e.id)
  }
  const restarted = boot(world, clock, { logger })
  await restarted.load()
  return { world, restarted, warns }
}

describe('reads with tombstones in the window', () => {
  it('queryHistory and the recent read still return a full page of live deliveries', async () => {
    const { restarted } = await seeded()
    const history = await restarted.queryHistory({ limit: 3 })
    expect(history.map((e) => e.createdAt)).toEqual([T0, T0, T0])
    expect(history).toHaveLength(3)
    expect((await restarted.tryQueryRecentPersisted(0))?.length).toBe(3)
    expect(await restarted.queryHistory({ limit: 2, status: 'pending' })).toHaveLength(2)
  })
  it('the last-run read skips tombstones silently: no malformed warn, newest live row wins', async () => {
    const { restarted, warns } = await seeded()
    const read = await restarted.queryLastRunRows(null, 100)
    expect(read.rows).toHaveLength(3)
    expect(read.rows.every((r) => r.createdAt === T0)).toBe(true)
    expect(warns.filter((m) => m.includes('malformed'))).toEqual([])
  })
})

describe('a send that completes while its delivery is being deleted', () => {
  it('does not write the row back as sent', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    let release: (r: { ok: true }) => void = () => undefined
    const delivering = new Promise<{ ok: true }>((r) => {
      release = r
    })
    let gate: () => void = () => undefined
    const putGate = new Promise<void>((r) => {
      gate = r
    })
    // The `sent` write is held: it is already in flight when the delete lands, and reaches the
    // store AFTER the tombstone.
    const kind: typeof world.records.kind = (...args) => {
      const handle = world.records.kind(...args)
      return new Proxy(handle, {
        get(target, prop) {
          if (prop === 'put') {
            return async (row: Parameters<typeof target.put>[0]) => {
              const data: unknown = row.data
              const status =
                typeof data === 'object' && data !== null && 'status' in data ? data.status : null
              if (status === 'sent') await putGate
              return target.put(row)
            }
          }
          const value = Reflect.get(target, prop)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    }
    const outbox = new NcOutbox({
      records: { kind },
      logger: makeSilentLogger(),
      deliver: () => delivering,
      now: () => clock.now,
      backoffBaseMs: 1_000,
      backoffCapMs: 1_000,
    })
    await outbox.enqueue([input()])
    const id = outbox.pendingEntries()[0]?.id ?? ''
    const draining = outbox.drainOnce()
    await Promise.resolve()
    release({ ok: true })
    await new Promise((r) => setTimeout(r, 0))
    expect(await outbox.deleteEntry(id)).toBe(true)
    gate()
    await draining
    await outbox.idle()
    expect(ncTable(world, 'outbox').get(id)?.['status']).toBe('deleted')
    expect(await outbox.getEntry(id)).toBeNull()
  })
})
