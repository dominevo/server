/** planning#1499: the store keeps one frame per set, extends it on later registrations, and drops it with the camera. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { InMemoryRecords } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { removeNcDeviceRows } from '../device-removal.js'
import {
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
