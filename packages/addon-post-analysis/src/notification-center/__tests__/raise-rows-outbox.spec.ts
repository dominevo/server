/**
 * planning#1504: the outbox row of a notification an addon raised.
 *
 * Disarm, one per gate:
 *  - drop `addon-raise` from `OUTBOX_RECORD_KINDS` -> "a restart keeps a waiting row" fails;
 *  - drop the `notAfter` check before the attempt -> "a restart after notAfter" fails;
 *  - drop the `notAfter` check on the retry -> "a retry that would land late" fails;
 *  - drop the cancel mark of an in-flight row -> "a row being sent" fails;
 *  - read the store only for an id this process remembers -> "a key sent longer ago" fails;
 *  - drop the `raising` map -> "two raises of one key at once" fails;
 *  - end the row a cancel took before its first await -> "a row sent while the cancel was
 *    writing" fails;
 *  - drop the wait on the raises in progress -> "a cancel that arrives while its raise" fails;
 *  - drop the `inFlight` test of the store rows in `cancelRaised` -> "a row whose sent write is
 *    still running" fails;
 *  - drop the wait of a raise on the cancel of its key -> "a raise that arrives while a cancel"
 *    fails;
 *  - drop the `sourceListed` filter -> "names the addons to watch" fails;
 *  - start a cancel without waiting for the one already running on its key -> "a second cancel
 *    of a key" fails.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type NcDeliverResult, NcOutbox, type NcOutboxEntry } from '../outbox.js'
import {
  RAISE_CANCELLED,
  RAISE_SOURCE_UNAVAILABLE,
  RAISE_TOO_LATE,
  raiseRowInput,
  raiseRuleId,
} from '../raise/raise-row.js'
import { holdWrite } from './support/hold-write.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const clock = { now: 1_000_000 }
const RULE = raiseRuleId('agenda')
const ROW_ID = `${RULE}:visit%3A42:tgt-1`

function row(overrides: { notAfter?: number; notBefore?: number; targetId?: string } = {}) {
  return raiseRowInput({
    raise: {
      addonId: 'agenda',
      occurrenceKey: 'visit:42',
      title: 'Visit at 10',
      body: 'Bring the folder',
      notAfter: overrides.notAfter ?? clock.now + 900_000,
    },
    targetId: overrides.targetId ?? 'tgt-1',
    sourceName: 'Agenda',
    priority: 3,
    now: clock.now,
    ...(overrides.notBefore !== undefined ? { notBefore: overrides.notBefore } : {}),
  })
}

function boot(
  world: InMemoryRecords,
  deliver: (entry: NcOutboxEntry) => Promise<NcDeliverResult>,
  extra: { sourceGone?: () => boolean; maxAttempts?: number } = {},
): NcOutbox {
  return new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver,
    now: () => clock.now,
    backoffBaseMs: 5_000,
    ...(extra.maxAttempts !== undefined ? { maxAttempts: extra.maxAttempts } : {}),
    ...(extra.sourceGone !== undefined ? { raiseSourceGone: extra.sourceGone } : {}),
  })
}

const stored = (world: InMemoryRecords, id = ROW_ID) => ncTable(world, 'outbox')!.get(id)
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('a raised row in the outbox', () => {
  it('is keyed by addon, encoded occurrence key and target', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    const answer = await outbox.raiseRow(row())
    expect(answer).toEqual({ status: 'queued', id: ROW_ID })
    expect(stored(world)).toMatchObject({
      recordKind: 'addon-raise',
      deviceId: 0,
      status: 'pending',
    })
  })

  it('a restart keeps a waiting row and sends it once due', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const first = boot(world, async () => ({ ok: true, delivered: true }))
    await first.raiseRow(row({ notBefore: 1_060_000 }))
    await first.drainOnce()
    expect(stored(world)!['status']).toBe('pending')
    clock.now = 1_061_000
    const seen: NcOutboxEntry[] = []
    const restarted = boot(world, async (entry) => {
      seen.push(entry)
      return { ok: true, delivered: true }
    })
    await restarted.load()
    await restarted.drainOnce()
    expect(seen.map((e) => e.payload.raise?.title)).toEqual(['Visit at 10'])
    expect(stored(world)!['status']).toBe('sent')
  })

  it('a restart after notAfter sends nothing and leaves too-late', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const first = boot(world, async () => ({ ok: true, delivered: true }))
    await first.raiseRow(row({ notAfter: 1_300_000, notBefore: 1_200_000 }))
    clock.now = 1_300_001
    let sends = 0
    const restarted = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    await restarted.load()
    await restarted.drainOnce()
    expect(sends).toBe(0)
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_TOO_LATE })
  })

  it('a retry that would land late ends the row too-late instead of waiting', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: false, error: 'relay down', permanent: false }))
    await outbox.raiseRow(row({ notAfter: 1_004_000 }))
    await outbox.drainOnce()
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_TOO_LATE, attempts: 1 })
    expect(outbox.pendingCount()).toBe(0)
  })

  it('a late group that reached somebody ends sent, with the unreached named', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({
      ok: false,
      error: 'b: push failed',
      permanent: false,
      retry: { members: ['b'], reached: true, clean: true },
    }))
    await outbox.raiseRow(row({ notAfter: 1_004_000 }))
    await outbox.drainOnce()
    const end = stored(world)!
    expect(end['status']).toBe('sent')
    expect(end['lastError']).toBe(`${RAISE_TOO_LATE}: b: push failed`)
  })

  it('a row whose addon is reported gone is not sent', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(
      world,
      async () => {
        sends += 1
        return { ok: true, delivered: true }
      },
      { sourceGone: () => true },
    )
    await outbox.raiseRow(row())
    await outbox.drainOnce()
    expect(sends).toBe(0)
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_SOURCE_UNAVAILABLE })
  })

  it('raising a key again answers duplicate, with the same row id', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.raiseRow(row())
    await outbox.drainOnce()
    expect(await outbox.raiseRow(row())).toEqual({ status: 'duplicate', id: ROW_ID })
    expect(stored(world)!['status']).toBe('sent')
  })

  it('a key sent longer ago than the outbox reloads is still a duplicate after a restart', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const deliver = async (): Promise<NcDeliverResult> => {
      sends += 1
      return { ok: true, delivered: true }
    }
    const first = boot(world, deliver)
    await first.raiseRow(row())
    await first.drainOnce()
    await first.idle()
    expect(sends).toBe(1)
    clock.now += 8 * 24 * 3_600_000
    const restarted = boot(world, deliver)
    await restarted.load()
    expect(await restarted.raiseRow(row())).toEqual({ status: 'duplicate', id: ROW_ID })
    await restarted.drainOnce()
    await restarted.idle()
    expect(sends).toBe(1)
    expect(stored(world)!['status']).toBe('sent')
  })

  it('two raises of one key at once store one row: one is queued, the other a duplicate', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    await outbox.load()
    let writes = 0
    const release = holdWrite(
      outbox,
      () => {
        writes += 1
        return true
      },
      false,
    )
    const both = Promise.all([outbox.raiseRow(row()), outbox.raiseRow(row())])
    await tick()
    release()
    expect((await both).map((answer) => answer.status).sort()).toEqual(['duplicate', 'queued'])
    expect(writes).toBe(1)
    await outbox.drainOnce()
    await outbox.idle()
    expect(sends).toBe(1)
  })

  it('two raises of one key at once both fail when the one write is refused', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.load()
    world.failWrites(true)
    const both = await Promise.all([outbox.raiseRow(row()), outbox.raiseRow(row())])
    expect(both.map((answer) => answer.status)).toEqual(['failed', 'failed'])
    world.failWrites(false)
    expect(await outbox.raiseRow(row())).toEqual({ status: 'queued', id: ROW_ID })
  })

  it('a refused write is not remembered: the next raise stores the row', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.load()
    world.failWrites(true)
    const refused = await outbox.raiseRow(row())
    expect(refused.status).toBe('failed')
    world.failWrites(false)
    expect(await outbox.raiseRow(row())).toEqual({ status: 'queued', id: ROW_ID })
    expect(stored(world)!['status']).toBe('pending')
  })

  it('an unreadable store answers failed, never duplicate or queued', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    world.failReads(true)
    expect((await outbox.raiseRow(row())).status).toBe('failed')
    world.failReads(false)
    expect(stored(world)).toBeUndefined()
  })
})

describe('cancelling a raised key', () => {
  it('a waiting row is cancelled and never sent', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    await outbox.raiseRow(row({ notBefore: 1_060_000 }))
    await outbox.raiseRow(row({ notBefore: 1_060_000, targetId: 'tgt-2' }))
    expect(await outbox.cancelRaised(RULE, 'visit:42')).toEqual({ status: 'cancelled', rows: 2 })
    clock.now = 1_061_000
    await outbox.drainOnce()
    expect(sends).toBe(0)
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_CANCELLED })
  })

  it('another addon cannot cancel the key', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.raiseRow(row({ notBefore: 1_060_000 }))
    expect(await outbox.cancelRaised(raiseRuleId('other'), 'visit:42')).toEqual({
      status: 'not-found',
      rows: 0,
    })
    expect(stored(world)!['status']).toBe('pending')
  })

  it('a cancelled key that never left may be raised again, with the new words', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const seen: NcOutboxEntry[] = []
    const outbox = boot(world, async (entry) => {
      seen.push(entry)
      return { ok: true, delivered: true }
    })
    await outbox.raiseRow(row({ notBefore: 1_060_000 }))
    await outbox.cancelRaised(RULE, 'visit:42')
    const again = raiseRowInput({
      raise: {
        addonId: 'agenda',
        occurrenceKey: 'visit:42',
        title: 'Visit moved to 11',
        body: '',
        notAfter: clock.now + 900_000,
      },
      targetId: 'tgt-1',
      sourceName: 'Agenda',
      priority: 3,
      now: clock.now,
    })
    expect(await outbox.raiseRow(again)).toEqual({ status: 'queued', id: ROW_ID })
    await outbox.drainOnce()
    expect(seen.map((e) => e.payload.raise?.title)).toEqual(['Visit moved to 11'])
  })

  it('a sent key answers already-sent and stays duplicate', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.raiseRow(row())
    await outbox.drainOnce()
    expect(await outbox.cancelRaised(RULE, 'visit:42')).toEqual({ status: 'already-sent', rows: 1 })
    expect((await outbox.raiseRow(row())).status).toBe('duplicate')
  })

  it('a row being sent answers sending, and its failure is not retried', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let release: (r: NcDeliverResult) => void = () => undefined
    const outbox = boot(
      world,
      () =>
        new Promise<NcDeliverResult>((resolve) => {
          release = resolve
        }),
    )
    await outbox.raiseRow(row())
    const drain = outbox.drainOnce()
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    expect(await outbox.cancelRaised(RULE, 'visit:42')).toEqual({ status: 'sending', rows: 1 })
    release({ ok: false, error: 'relay down', permanent: false })
    await drain
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_CANCELLED })
    expect(outbox.pendingCount()).toBe(0)
  })

  it('finds a waiting row this process never loaded', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const first = boot(world, async () => ({ ok: true, delivered: true }))
    await first.raiseRow(row({ notBefore: 1_060_000 }))
    const cold = boot(world, async () => ({ ok: true, delivered: true }))
    expect(await cold.cancelRaised(RULE, 'visit:42')).toEqual({ status: 'cancelled', rows: 1 })
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_CANCELLED })
  })

  it('a row sent while the cancel was writing another stays sent, and is not counted cancelled', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    const otherId = `${RULE}:visit%3A42:tgt-2`
    await outbox.raiseRow(row({ targetId: 'tgt-1', notBefore: 1_500_000 }))
    await outbox.raiseRow(row({ targetId: 'tgt-2' }))
    const release = holdWrite(
      outbox,
      (written) => written.includes('tgt-1') && written.includes(RAISE_CANCELLED),
      false,
    )
    const cancel = outbox.cancelRaised(RULE, 'visit:42')
    await tick()
    await outbox.drainOnce()
    await outbox.idle()
    expect(sends).toBe(1)
    release()
    // One row was cancelled, the other left: the key is cancelled for the row still waiting.
    expect(await cancel).toEqual({ status: 'cancelled', rows: 2 })
    expect(stored(world, otherId)!['status']).toBe('sent')
    expect(stored(world, otherId)!['lastError']).toBeUndefined()
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_CANCELLED })
  })

  it('a cancel that arrives while its raise is being stored waits for it, then cancels the row', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    await outbox.load()
    const release = holdWrite(outbox, (written) => written.includes('"pending"'), true)
    const raise = outbox.raiseRow(row())
    await tick()
    const cancel = outbox.cancelRaised(RULE, 'visit:42')
    await tick()
    release()
    expect(await raise).toEqual({ status: 'queued', id: ROW_ID })
    expect(await cancel).toEqual({ status: 'cancelled', rows: 1 })
    await outbox.drainOnce()
    await outbox.idle()
    expect(sends).toBe(0)
    expect(stored(world)).toMatchObject({ status: 'dead', lastError: RAISE_CANCELLED })
  })

  it('a row whose sent write is still running answers sending, and stays sent', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.raiseRow(row())
    const release = holdWrite(outbox, (written) => written.includes('"sent"'), false)
    const drain = outbox.drainOnce()
    await tick()
    await tick()
    // Sent, no longer waiting in memory, and the store still says `pending`.
    expect(outbox.pendingCount()).toBe(0)
    expect(stored(world)!['status']).toBe('pending')
    expect(await outbox.cancelRaised(RULE, 'visit:42')).toEqual({ status: 'sending', rows: 1 })
    release()
    await drain
    await outbox.idle()
    expect(stored(world)!['status']).toBe('sent')
    expect(stored(world)!['lastError']).toBeUndefined()
  })

  it('a raise that arrives while a cancel of its key is writing waits for it, then is new', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    let sends = 0
    const outbox = boot(world, async () => {
      sends += 1
      return { ok: true, delivered: true }
    })
    await outbox.raiseRow(row({ notBefore: 1_060_000 }))
    const release = holdWrite(outbox, (written) => written.includes(RAISE_CANCELLED), false)
    const cancel = outbox.cancelRaised(RULE, 'visit:42')
    await tick()
    const again = outbox.raiseRow(row())
    await tick()
    release()
    expect(await cancel).toEqual({ status: 'cancelled', rows: 1 })
    expect(await again).toEqual({ status: 'queued', id: ROW_ID })
    expect(stored(world)!['status']).toBe('pending')
    await outbox.drainOnce()
    await outbox.idle()
    expect(sends).toBe(1)
  })

  it('a second cancel of a key runs after the first, so a raise waits for both', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    await outbox.raiseRow(row({ notBefore: 1_060_000 }))
    // Only the first `dead` write is held.
    let deadWrites = 0
    const release = holdWrite(
      outbox,
      (written) => written.includes(RAISE_CANCELLED) && deadWrites++ === 0,
      false,
    )
    const first = outbox.cancelRaised(RULE, 'visit:42')
    await tick()
    const second = outbox.cancelRaised(RULE, 'visit:42')
    await tick()
    const again = outbox.raiseRow(row())
    await tick()
    await tick()
    release()
    expect(await first).toEqual({ status: 'cancelled', rows: 1 })
    expect(await second).toEqual({ status: 'cancelled', rows: 1 })
    expect(await again).toEqual({ status: 'queued', id: ROW_ID })
    // The late write of the first cancel did not land on the new row.
    expect(stored(world)!['status']).toBe('pending')
  })

  it('names the addons to watch: only those listed when they raised a row that still waits', async () => {
    clock.now = 1_000_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: true, delivered: true }))
    const raised = (addonId: string, sourceListed?: boolean) =>
      raiseRowInput({
        raise: {
          addonId,
          occurrenceKey: 'k',
          title: 't',
          body: 'b',
          notAfter: clock.now + 900_000,
          ...(sourceListed !== undefined ? { sourceListed } : {}),
        },
        targetId: 'tgt-1',
        sourceName: addonId,
        priority: 3,
        now: clock.now,
        notBefore: clock.now + 60_000,
      })
    expect(outbox.raisedPendingSources()).toEqual([])
    await outbox.raiseRow(raised('agenda', true))
    await outbox.raiseRow(raised('weather', false))
    await outbox.raiseRow(raised('garden'))
    expect(outbox.raisedPendingSources()).toEqual(['agenda'])
    await outbox.cancelRaised(raiseRuleId('agenda'), 'k')
    expect(outbox.raisedPendingSources()).toEqual([])
  })
})
