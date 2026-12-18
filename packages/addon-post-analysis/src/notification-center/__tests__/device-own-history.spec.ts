/**
 * `notification-rules.getOwnHistory` (planning#1344): the notifications a DEVICE credential's own
 * phone was sent, read off the REAL outbox through the REAL `listOwnHistory` wiring.
 *
 * Disarm (each flips cases below): drop the `targetIds` / own-target set -> the "other device"
 * rows come back; drop `statuses: ['sent']` -> the dead row is listed; let the tombstone through
 * `queryHistory` -> the deleted row is listed; take the device from the input instead of the
 * credential binding -> `refuses a caller without a device credential` fails; hand out the
 * thumbnail without the index lookup -> `a delivery the index does not hold has no thumbnail`.
 */
import {
  appTargetId,
  type CapCaller,
  type NcHistoryEntry,
  type NcOwnHistoryResult,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { readDeviceOwnHistory } from '../device-own-history.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcOutbox, type NcDeliverResult, type NcOutboxEnqueueInput } from '../outbox.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { listOwnHistory, toStoreQuery } from '../own-history.js'
import { outboxEntryToHistory } from '../rules-provider.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const WATCH_A = 7
const WATCH_B = 9
const USER = 'alice'

function rowInput(recordId: string, targetId: string, extra?: { groupedInto: string }) {
  const input: NcOutboxEnqueueInput = {
    ruleId: 'rule-1',
    targetId,
    deviceId: 104,
    recordKind: 'object-event',
    recordId,
    trackId: recordId,
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      ...(extra !== undefined ? { groupedInto: extra.groupedInto } : {}),
      subject: {
        deviceId: 104,
        trackId: recordId,
        eventId: recordId,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
  return input
}

async function world() {
  const records = makeNcRecords()
  const clock = { now: T0 }
  const outcomes = new Map<string, NcDeliverResult>()
  const outbox = new NcOutbox({
    records: records.records,
    logger: makeSilentLogger(),
    deliver: async (entry) =>
      outcomes.get(entry.recordId) ?? {
        ok: true,
        renderedTitle: `Title ${entry.recordId}`,
        renderedBody: `Body ${entry.recordId}`,
      },
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  const index = new NcDeliveryIndex(() => clock.now)
  const texts = new NcTextCatalog()
  const listOwn = (
    own: () => Promise<readonly string[]>,
    query: Parameters<typeof listOwnHistory>[1],
  ) =>
    listOwnHistory(
      {
        ownTargetIds: own,
        readBatch: async (batch) => {
          const rows = await outbox.queryHistory(toStoreQuery(batch))
          const mapped: NcHistoryEntry[] = rows.map((row) => outboxEntryToHistory(texts, row))
          return mapped
        },
      },
      query,
    )
  /** One delivered notification, at `at`, to a target. */
  const deliver = async (recordId: string, targetId: string, at: number): Promise<string> => {
    clock.now = at
    await outbox.enqueue([rowInput(recordId, targetId)])
    await outbox.drainOnce()
    return `rule-1:${recordId}:${targetId}`
  }
  const read = (
    deviceBinding: number | undefined,
    input: Partial<Parameters<typeof readDeviceOwnHistory>[1]> = {},
  ) => {
    const caller: CapCaller | undefined =
      deviceBinding === undefined
        ? { userId: USER, isAdmin: false }
        : { userId: USER, isAdmin: false, deviceBinding }
    return readDeviceOwnHistory(
      {
        listOwnHistory: listOwn,
        deliveryIndex: index,
        logger: makeSilentLogger(),
      },
      { caller, ...input },
    )
  }
  return { outbox, outcomes, index, deliver, read, clock, records }
}

function idsOf(result: NcOwnHistoryResult): string[] {
  if (result.unchanged) throw new Error('expected entries')
  return result.entries.map((e) => e.id)
}

describe('getOwnHistory: whose rows', () => {
  it("lists the calling device's own delivered rows only, newest first, with the words as sent", async () => {
    const w = await world()
    const a1 = await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    const other = await w.deliver('ev2', appTargetId(WATCH_B), T0 + 2_000)
    const a2 = await w.deliver('ev3', appTargetId(WATCH_A), T0 + 3_000)
    const group = await w.deliver('ev4', 'group-x', T0 + 4_000)

    const mine = await w.read(WATCH_A)
    if (mine.unchanged) throw new Error('expected entries')
    expect(mine.entries.map((e) => e.id)).toEqual([a2, a1])
    expect(mine.entries[0]).toMatchObject({
      at: T0 + 3_000,
      title: 'Title ev3',
      body: 'Body ev3',
      deviceId: 104,
      kind: 'object-event',
    })
    // The other device's row and a group's row are not this device's.
    expect(idsOf(mine)).not.toContain(other)
    expect(idsOf(mine)).not.toContain(group)
    // The same store, read as the other device, gives ITS row and none of the first device's.
    expect(idsOf(await w.read(WATCH_B))).toEqual([other])
  })

  it('does not list a delivery folded into a group summary', async () => {
    const w = await world()
    const kept = await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    const folded = await w.deliver('ev2', appTargetId(WATCH_A), T0 + 2_000)
    // A folded member settles `sent` once its summary is delivered: the row carries `groupedInto`.
    const rows = w.records.records.kind(ncDurableRecordKinds.outbox)
    const row = await rows.get(folded)
    if (row === null) throw new Error('the row is stored')
    const payload = row.data['payload']
    await rows.put({
      id: folded,
      deviceId: 104,
      data: {
        ...row.data,
        payload: {
          ...(typeof payload === 'object' ? payload : {}),
          groupedInto: 'summary-1',
        },
      },
    })
    expect(idsOf(await w.read(WATCH_A))).toEqual([kept])
  })

  it('refuses a caller without a device credential', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    await expect(w.read(undefined)).rejects.toThrow(/device credential/)
  })

  it('lists neither a deleted, a dead nor a still pending delivery', async () => {
    const w = await world()
    const kept = await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    const deleted = await w.deliver('ev2', appTargetId(WATCH_A), T0 + 2_000)
    await w.outbox.deleteEntry(deleted)
    w.outcomes.set('ev3', { ok: false, error: 'gone', permanent: true })
    await w.deliver('ev3', appTargetId(WATCH_A), T0 + 3_000)
    w.outcomes.set('ev4', { ok: false, error: 'later', permanent: false })
    await w.deliver('ev4', appTargetId(WATCH_A), T0 + 4_000)
    expect(idsOf(await w.read(WATCH_A))).toEqual([kept])
  })
})

describe('getOwnHistory: paging and the unchanged path', () => {
  it('pages with a cursor, ends without one, and never repeats a row', async () => {
    const w = await world()
    const ids: string[] = []
    for (let i = 1; i <= 5; i++)
      ids.push(await w.deliver(`ev${i}`, appTargetId(WATCH_A), T0 + i * 1_000))
    const newest = [...ids].reverse()

    const first = await w.read(WATCH_A, { limit: 2 })
    if (first.unchanged) throw new Error('expected entries')
    expect(first.entries.map((e) => e.id)).toEqual(newest.slice(0, 2))
    expect(first.nextCursor).toBeDefined()
    const second = await w.read(WATCH_A, {
      limit: 2,
      cursor: first.nextCursor,
    })
    if (second.unchanged) throw new Error('expected entries')
    expect(second.entries.map((e) => e.id)).toEqual(newest.slice(2, 4))
    const third = await w.read(WATCH_A, {
      limit: 2,
      cursor: second.nextCursor,
    })
    if (third.unchanged) throw new Error('expected entries')
    expect(third.entries.map((e) => e.id)).toEqual(newest.slice(4))
    expect(third.nextCursor).toBeUndefined()
  })

  it('pages through rows that share one millisecond', async () => {
    const w = await world()
    const ids: string[] = []
    for (let i = 1; i <= 4; i++) ids.push(await w.deliver(`ev${i}`, appTargetId(WATCH_A), T0))
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 6; page++) {
      const out = await w.read(WATCH_A, {
        limit: 1,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      if (out.unchanged) throw new Error('expected entries')
      seen.push(...out.entries.map((e) => e.id))
      cursor = out.nextCursor
      if (cursor === undefined) break
    }
    expect([...seen].sort()).toEqual([...ids].sort())
  })

  it('refuses a cursor this hub did not issue', async () => {
    const w = await world()
    await expect(w.read(WATCH_A, { cursor: 'not-a-cursor' })).rejects.toThrow(/cursor/)
  })

  it('answers unchanged for the revision it gave, and a new row changes it', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    const first = await w.read(WATCH_A)
    if (first.unchanged) throw new Error('expected entries')
    expect(await w.read(WATCH_A, { ifChangedSince: first.revision })).toEqual({
      unchanged: true,
    })
    // Another device's delivery does not move this device's revision.
    await w.deliver('ev2', appTargetId(WATCH_B), T0 + 2_000)
    expect(await w.read(WATCH_A, { ifChangedSince: first.revision })).toEqual({
      unchanged: true,
    })
    await w.deliver('ev3', appTargetId(WATCH_A), T0 + 3_000)
    const changed = await w.read(WATCH_A, { ifChangedSince: first.revision })
    if (changed.unchanged) throw new Error('expected a new answer')
    expect(changed.revision).not.toBe(first.revision)
    expect(changed.entries).toHaveLength(2)
  })
})

describe('getOwnHistory: the thumbnail', () => {
  it('is a width-bound relative media path for a delivery the index holds a still of, for its owner', async () => {
    const w = await world()
    const id = await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    const bare = await w.deliver('ev2', appTargetId(WATCH_A), T0 + 2_000)
    w.index.register({
      deliveryId: id,
      ownerUserId: USER,
      cameraDeviceId: 104,
      media: [
        { kind: 'clip', artifactId: 'a-clip' },
        { kind: 'still', artifactId: 'a-still' },
      ],
    })
    const out = await w.read(WATCH_A)
    if (out.unchanged) throw new Error('expected entries')
    expect(out.entries.find((e) => e.id === id)?.thumbnail).toBe(`media/${id}/still?w=256`)
    // A delivery the index does not hold has no thumbnail (never an empty link).
    expect(out.entries.find((e) => e.id === bare)?.thumbnail).toBeUndefined()
  })

  it('is absent when the delivery was addressed to someone else', async () => {
    const w = await world()
    const id = await w.deliver('ev1', appTargetId(WATCH_A), T0 + 1_000)
    w.index.register({
      deliveryId: id,
      ownerUserId: 'mallory',
      media: [{ kind: 'still', artifactId: 'a-still' }],
    })
    const out = await w.read(WATCH_A)
    if (out.unchanged) throw new Error('expected entries')
    expect(out.entries[0]?.thumbnail).toBeUndefined()
  })
})
