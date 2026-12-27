/** planning#1499: the store keeps one frame per set, extends it on later registrations, and drops it with the camera. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InMemoryRecords, RecordKindHandle } from '@dominevo/types'
import type { DurableLedgerBody } from '../../durable/durable-record-body.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { removeNcDeviceRows } from '../device-removal.js'
import {
  buildFramelessSet,
  buildReviewSet,
  REVIEW_SET_MAX,
  REVIEW_SET_TTL_MS,
  type BuildReviewSetInput,
} from '../review-set.js'
import { NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { makeNcRecords, ncTable, withNcFaults } from './support/nc-test-deps.js'

let world: InMemoryRecords
let clock = 1_766_480_000_000
let blobs: Map<string, Buffer>
let writes = 0

const fakeBlobs: ReviewSetBlobs = {
  write: async (deviceId, id, bytes) => {
    writes += 1
    blobs.set(`${deviceId}/${id}`, bytes)
  },
  read: async (deviceId, id) => {
    const b = blobs.get(`${deviceId}/${id}`)
    if (b === undefined) throw new Error('missing')
    return b
  },
  delete: async (deviceId, id) => {
    blobs.delete(`${deviceId}/${id}`)
  },
}

function makeStore(): NcReviewSetStore {
  return new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
    blobs: fakeBlobs,
    now: () => clock,
  })
}

function input(over: Partial<BuildReviewSetInput> = {}): BuildReviewSetInput {
  return {
    recordId: 'rec-1',
    deviceId: 12,
    subjectTrackId: 't1',
    at: clock,
    width: 100,
    height: 50,
    tracks: [{ trackId: 't1', className: 'person', bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }],
    zones: [],
    trail: [],
    now: clock,
    ...over,
  }
}

beforeEach(() => {
  world = makeNcRecords()
  clock = 1_766_480_000_000
  blobs = new Map()
  writes = 0
})

describe('NcReviewSetStore.ensure', () => {
  it('two targets and a retry of one record write ONE frame and one row', async () => {
    const store = makeStore()
    const built = buildReviewSet(input()).row
    const results = await Promise.all([
      store.ensure(built, Buffer.from('jpeg')),
      store.ensure(built, Buffer.from('jpeg')),
      store.ensure(built, Buffer.from('jpeg')),
    ])
    expect(writes).toBe(1)
    expect(ncTable(world, 'review-sets').size).toBe(1)
    expect(results.filter((r) => r.created)).toHaveLength(1)
  })

  it('a later registration extends the life and keeps the answers', async () => {
    const store = makeStore()
    const built = buildReviewSet(input()).row
    await store.ensure(built, Buffer.from('jpeg'))
    await store.withSet(built.id, () =>
      store.setAnswered(built.id, 'b1', { answerId: 'correct', at: clock }),
    )
    clock += 3600_000
    const again = await store.ensure(built, Buffer.from('other'))
    expect(again.created).toBe(false)
    expect(again.row.expiresAt).toBe(clock + REVIEW_SET_TTL_MS)
    expect(again.row.boxes[0]?.answered?.answerId).toBe('correct')
    expect((await store.readFrame(again.row)).toString()).toBe('jpeg')
  })

  it('removes the frame when the row could not be written, and says the write failed', async () => {
    const failing = new NcReviewSetStore({
      records: withNcFaults(world, {
        write: (kind) => (kind === 'review-sets' ? 'sqlite busy' : null),
      }).records,
      logger: makeSilentLogger(),
      blobs: fakeBlobs,
      now: () => clock,
    })
    await expect(failing.ensure(buildReviewSet(input()).row, Buffer.from('jpeg'))).rejects.toThrow(
      'sqlite busy',
    )
    expect(blobs.size).toBe(0)
  })

  it('keeps at most the cap, dropping the oldest and their frames', async () => {
    const store = makeStore()
    for (let i = 0; i <= REVIEW_SET_MAX; i += 1) {
      clock += 1
      await store.ensure(
        buildReviewSet(input({ recordId: `rec-${i}`, now: clock })).row,
        Buffer.from('j'),
      )
    }
    expect(ncTable(world, 'review-sets').size).toBe(REVIEW_SET_MAX)
    expect(blobs.size).toBe(REVIEW_SET_MAX)
  }, 60_000)

  it('a set over the cap that could not be removed is not counted as dropped', async () => {
    const logs: LogLine[] = []
    const store = new NcReviewSetStore({
      records: world.records,
      logger: makeRecordingLogger(logs),
      blobs: {
        ...fakeBlobs,
        delete: async () => {
          throw new Error('EIO')
        },
      },
      now: () => clock,
    })
    for (let i = 0; i <= REVIEW_SET_MAX; i += 1) {
      clock += 1
      await store.ensure(
        buildReviewSet(input({ recordId: `rec-${i}`, now: clock })).row,
        Buffer.from('j'),
      )
    }
    expect(ncTable(world, 'review-sets').size).toBe(REVIEW_SET_MAX + 1)
    const lines = logs.filter((l) => l.message.includes('over the cap'))
    expect(lines.map((l) => [l.message, l.extras])).toEqual([
      [
        'review sets over the cap: the oldest could not be removed',
        { meta: { notRemoved: 1, cap: REVIEW_SET_MAX } },
      ],
    ])
  }, 60_000)
})

function reviewKind(): RecordKindHandle<DurableLedgerBody> {
  return world.records.kind(ncDurableRecordKinds['review-sets'])
}

/** A store whose frame write is held open (or fails), to look at the row mid-write. */
function storeWithBlobWrite(write: ReviewSetBlobs['write']): NcReviewSetStore {
  return new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
    blobs: { ...fakeBlobs, write },
    now: () => clock,
  })
}

describe('NcReviewSetStore.ensure writes the row first (planning#1499)', () => {
  it('while the frame is being written the row exists but no reader sees the set', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const store = storeWithBlobWrite(async (deviceId, id, bytes) => {
      await gate
      await fakeBlobs.write(deviceId, id, bytes)
    })
    const built = buildReviewSet(input()).row
    const pending = store.ensure(built, Buffer.from('jpeg'))
    await vi.waitFor(() => expect(ncTable(world, 'review-sets').size).toBe(1))
    expect(await store.get(built.id)).toBeNull()
    release()
    const done = await pending
    expect(done.created).toBe(true)
    expect((await store.get(built.id))?.id).toBe(built.id)
  })

  it('a crash after the row, before the frame: the sweep removes the row though no file exists', async () => {
    const crashing = storeWithBlobWrite(async () => {
      throw new Error('process died')
    })
    const built = buildReviewSet(input()).row
    await expect(crashing.ensure(built, Buffer.from('jpeg'))).rejects.toThrow('process died')
    // The failed write cleans up after itself; a CRASH leaves the row, so put it back as the
    // process would have left it.
    await reviewKind().put({
      id: built.id,
      deviceId: built.deviceId,
      data: {
        expiresAt: built.expiresAt,
        createdAt: built.createdAt,
        row: { ...built, ready: false },
      },
    })
    expect(blobs.size).toBe(0)
    clock += REVIEW_SET_TTL_MS + 1
    expect(await makeStore().prune()).toBe(1)
    expect(ncTable(world, 'review-sets').size).toBe(0)
  })

  it('a crash after the frame, before ready: the sweep and the device removal delete file and row', async () => {
    const store = storeWithBlobWrite(async (deviceId, id, bytes) => {
      await fakeBlobs.write(deviceId, id, bytes)
      throw new Error('process died')
    })
    const built = buildReviewSet(input()).row
    await expect(store.ensure(built, Buffer.from('jpeg'))).rejects.toThrow('process died')
    const left = async (): Promise<void> => {
      await reviewKind().put({
        id: built.id,
        deviceId: built.deviceId,
        data: {
          expiresAt: built.expiresAt,
          createdAt: built.createdAt,
          row: { ...built, ready: false },
        },
      })
      blobs.set(`${built.deviceId}/${built.id}`, Buffer.from('jpeg'))
    }
    await left()
    clock += REVIEW_SET_TTL_MS + 1
    expect(await makeStore().prune()).toBe(1)
    expect(blobs.size).toBe(0)
    expect(ncTable(world, 'review-sets').size).toBe(0)
    await left()
    expect(await makeStore().removeForDevice(built.deviceId)).toBe(1)
    expect(blobs.size).toBe(0)
    expect(ncTable(world, 'review-sets').size).toBe(0)
  })

  it('a retry over a not-ready row completes it, and concurrent retries still make one set', async () => {
    const built = buildReviewSet(input()).row
    await reviewKind().put({
      id: built.id,
      deviceId: built.deviceId,
      data: {
        expiresAt: built.expiresAt,
        createdAt: built.createdAt,
        row: { ...built, ready: false },
      },
    })
    const store = makeStore()
    expect(await store.get(built.id)).toBeNull()
    await Promise.all([
      store.ensure(built, Buffer.from('jpeg')),
      store.ensure(built, Buffer.from('jpeg')),
    ])
    expect(writes).toBe(1)
    expect(ncTable(world, 'review-sets').size).toBe(1)
    const row = await store.get(built.id)
    expect(row?.ready).toBe(true)
    expect((await store.readFrame(built)).toString()).toBe('jpeg')
  })

  it('a failed frame write deletes the row and the error reaches the caller', async () => {
    const store = storeWithBlobWrite(async () => {
      throw new Error('disk full')
    })
    const built = buildReviewSet(input()).row
    await expect(store.ensure(built, Buffer.from('jpeg'))).rejects.toThrow('disk full')
    expect(ncTable(world, 'review-sets').size).toBe(0)
    expect(await store.get(built.id)).toBeNull()
  })

  it('the cap counts a not-ready row and never evicts one being written', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = storeWithBlobWrite(async (deviceId, id, bytes) => {
      await gate
      await fakeBlobs.write(deviceId, id, bytes)
    })
    clock += 1
    const writing = buildReviewSet(input({ recordId: 'rec-writing', now: clock })).row
    const pending = slow.ensure(writing, Buffer.from('j'))
    await vi.waitFor(() => expect(ncTable(world, 'review-sets').has(writing.id)).toBe(true))
    // The oldest row is the one being written; REVIEW_SET_MAX newer sets push the total over the cap.
    const store = makeStore()
    for (let i = 0; i < REVIEW_SET_MAX; i += 1) {
      clock += 1
      await store.ensure(
        buildReviewSet(input({ recordId: `rec-${i}`, now: clock })).row,
        Buffer.from('j'),
      )
    }
    expect(ncTable(world, 'review-sets').has(writing.id)).toBe(true)
    expect(ncTable(world, 'review-sets').size).toBe(REVIEW_SET_MAX)
    release()
    await pending
    expect((await slow.get(writing.id))?.ready).toBe(true)
  }, 60_000)
})

describe('a set that asks about a count and has no frame (planning#1650)', () => {
  const count = { counted: 1, countedTrackIds: ['t1'] }
  const frameless = () =>
    buildFramelessSet({
      recordId: 'rec-1',
      deviceId: 12,
      subjectTrackId: 't1',
      at: clock,
      noFrame: 'no-source-frame',
      count,
      now: clock,
    })

  it('takes the frame and the boxes a later notification of the same event has, and keeps the answers', async () => {
    const store = makeStore()
    const { row } = await store.ensure(frameless(), null)
    expect(writes).toBe(0)
    await store.setCountAnswer(row.id, {
      userId: 'ann',
      right: true,
      at: clock,
      photoKept: false,
    })
    await store.ensure(buildReviewSet(input({ count })).row, Buffer.from('jpg'))
    const got = await store.get(row.id)
    expect(got?.noFrame).toBeUndefined()
    expect(got?.boxes).toHaveLength(1)
    expect(got?.count).toMatchObject({
      boxIds: ['b1'],
      answers: [{ userId: 'ann', photoKept: false }],
    })
    // And one without a frame never takes it away.
    await store.ensure(frameless(), null)
    expect((await store.get(row.id))?.noFrame).toBeUndefined()
  })

  it('stays as it was when that frame cannot be stored', async () => {
    const store = new NcReviewSetStore({
      records: world.records,
      logger: makeSilentLogger(),
      blobs: {
        ...fakeBlobs,
        write: async () => {
          throw new Error('disk full')
        },
      },
      now: () => clock,
    })
    const { row } = await store.ensure(frameless(), null)
    await store.ensure(buildReviewSet(input({ count })).row, Buffer.from('jpg'))
    expect((await store.get(row.id))?.noFrame).toBe('no-source-frame')
  })
})

describe('NcReviewSetStore retention', () => {
  it('prune drops an expired set with its frame and keeps a live one', async () => {
    const store = makeStore()
    const old = buildReviewSet(input({ recordId: 'old' })).row
    await store.ensure(old, Buffer.from('a'))
    clock += REVIEW_SET_TTL_MS + 1
    const fresh = buildReviewSet(input({ recordId: 'fresh', now: clock })).row
    await store.ensure(fresh, Buffer.from('b'))
    expect(await store.prune()).toBe(1)
    expect([...ncTable(world, 'review-sets').keys()]).toEqual([fresh.id])
    expect([...blobs.keys()]).toEqual([`12/${fresh.id}`])
  })
})

describe('NcReviewSetStore.get past its life (planning#1499)', () => {
  it('a set past expiresAt is gone for a reader even before the sweep ran', async () => {
    const store = makeStore()
    const row = buildReviewSet(input()).row
    await store.ensure(row, Buffer.from('a'))
    expect((await store.get(row.id))?.id).toBe(row.id)
    clock = row.expiresAt + 1
    expect(await store.get(row.id)).toBeNull()
    // The row is still on disk until the sweep: only the reader's view changed.
    expect(ncTable(world, 'review-sets').has(row.id)).toBe(true)
  })
})

describe('device removal', () => {
  it('deletes the camera frames and rows, and only that camera', async () => {
    const store = makeStore()
    const mine = buildReviewSet(input({ recordId: 'a', deviceId: 12 })).row
    const other = buildReviewSet(input({ recordId: 'b', deviceId: 13 })).row
    await store.ensure(mine, Buffer.from('x'))
    await store.ensure(other, Buffer.from('y'))
    const counts = await removeNcDeviceRows(
      {
        records: world.records,
        logger: makeSilentLogger(),
        evictMirrors: () => undefined,
        dropReviewSets: (id) => store.removeForDevice(id),
      },
      12,
    )
    expect([...blobs.keys()]).toEqual([`13/${other.id}`])
    expect([...ncTable(world, 'review-sets').keys()]).toEqual([other.id])
    expect(counts['nc-review-sets']).toBe(0)
  })
})
