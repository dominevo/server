/**
 * planning#1504: the outbox row of a notification an addon raised.
 *
 * Disarm, one per gate:
 *  - drop `addon-raise` from `OUTBOX_RECORD_KINDS` -> "a restart keeps a waiting row" fails;
 *  - drop the `notAfter` check before the attempt -> "a restart after notAfter" fails;
 *  - drop the `notAfter` check on the retry -> "a retry that would land late" fails;
 *  - drop the cancel mark of an in-flight row -> "a row being sent" fails.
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

  it('a row whose addon is switched off is not sent', async () => {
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
})
