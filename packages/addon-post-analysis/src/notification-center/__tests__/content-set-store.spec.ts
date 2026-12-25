/**
 * planning#1502: the frozen content of a notification lives in the review-set store: the row first
 * (not ready), the answer's bytes, then ready; it is never rewritten, it expires with the sets and
 * the sweep removes its bytes.
 *
 * Disarm: write the bytes before the row -> the crash case leaves bytes no row names; skip the
 * content branch of the drop -> the sweep case leaves the bytes behind.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  buildContentSet,
  CONTENT_SET_MAX,
  CONTENT_SET_POSTS_MAX,
  ContentSetRowSchema,
  groupPostDeliveryId,
  isContentSetId,
} from '../content-set.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { buildReviewSet, REVIEW_SET_MAX, REVIEW_SET_TTL_MS } from '../review-set.js'
import { type ContentSetBlobs, NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

let world: InMemoryRecords
let clock = 1_766_480_000_000
let frames: Map<string, Buffer>
let contents: Map<string, Buffer>
let failWrite = false
/** What the row said when the bytes were written. */
let rowAtBlobWrite: unknown

const frameBlobs: ReviewSetBlobs = {
  write: async (deviceId, id, bytes) => void frames.set(`${deviceId}/${id}`, bytes),
  read: async (deviceId, id) => {
    const b = frames.get(`${deviceId}/${id}`)
    if (b === undefined) throw new Error('missing')
    return b
  },
  delete: async (deviceId, id) => void frames.delete(`${deviceId}/${id}`),
}
const contentBlobs: ContentSetBlobs = {
  write: async (id, bytes) => {
    rowAtBlobWrite = ncTable(world, 'review-sets').get(id)?.['row']
    if (failWrite) throw new Error('disk full')
    contents.set(id, bytes)
  },
  read: async (id) => {
    const b = contents.get(id)
    if (b === undefined) throw new Error('missing')
    return b
  },
  delete: async (id) => void contents.delete(id),
}

function makeStore(withContent = true, logs?: LogLine[]): NcReviewSetStore {
  return new NcReviewSetStore({
    records: world.records,
    logger: logs === undefined ? makeSilentLogger() : makeRecordingLogger(logs),
    blobs: frameBlobs,
    ...(withContent ? { contentBlobs } : {}),
    now: () => clock,
  })
}

const row = (deliveryId = 'rule-1:ev-1:tgt-1', deviceId = 0) =>
  buildContentSet({ deliveryId, deviceId, bytes: 4, now: clock })

beforeEach(() => {
  world = makeNcRecords()
  clock = 1_766_480_000_000
  frames = new Map()
  contents = new Map()
  failWrite = false
  rowAtBlobWrite = undefined
})

describe('the frozen content in the review-set store (planning#1502)', () => {
  it('writes the row not ready, then the bytes, then ready', async () => {
    const store = makeStore()
    const built = row()
    const kept = await store.ensureContent(built, Buffer.from('{"v"'))
    expect(ContentSetRowSchema.parse(rowAtBlobWrite).ready).toBe(false)
    expect(kept.ready).toBe(true)
    expect(isContentSetId(kept.id)).toBe(true)
    const read = await store.getContent(built.id)
    expect(read?.deliveryId).toBe('rule-1:ev-1:tgt-1')
    expect((await store.readContent(kept)).toString()).toBe('{"v"')
  })

  it('a failed write leaves neither a row nor bytes, and throws', async () => {
    const store = makeStore()
    failWrite = true
    await expect(store.ensureContent(row(), Buffer.from('x'))).rejects.toThrow('disk full')
    expect(ncTable(world, 'review-sets').size).toBe(0)
    expect(contents.size).toBe(0)
  })

  it('a retry of the send keeps what was frozen and only extends its life', async () => {
    const store = makeStore()
    const built = row()
    await store.ensureContent(built, Buffer.from('first'))
    clock += 3_600_000
    const again = await store.ensureContent(
      { ...built, bytes: 6, createdAt: clock, expiresAt: clock + REVIEW_SET_TTL_MS },
      Buffer.from('second'),
    )
    expect((await store.readContent(again)).toString()).toBe('first')
    expect(again.expiresAt).toBe(clock + REVIEW_SET_TTL_MS)
  })

  it('an expired content reads as absent; the sweep removes row and bytes', async () => {
    const store = makeStore()
    const built = row()
    await store.ensureContent(built, Buffer.from('x'))
    clock += REVIEW_SET_TTL_MS
    expect(await store.getContent(built.id)).toBeNull()
    clock += 1
    expect(await store.prune()).toBe(1)
    expect(ncTable(world, 'review-sets').size).toBe(0)
    expect(contents.size).toBe(0)
  })

  it('a review set and a content share the store without reading each other', async () => {
    const store = makeStore()
    const review = buildReviewSet({
      recordId: 'ev-1',
      deviceId: 12,
      subjectTrackId: 't1',
      at: clock,
      width: 10,
      height: 10,
      tracks: [],
      zones: [],
      trail: [],
      now: clock,
    }).row
    await store.ensure(review, Buffer.from('jpeg'))
    const built = row('d-2', 12)
    await store.ensureContent(built, Buffer.from('json'))
    expect(ncTable(world, 'review-sets').size).toBe(2)
    expect((await store.get(review.id))?.id).toBe(review.id)
    // The camera's removal takes both.
    expect(await store.removeForDevice(12)).toBe(2)
    expect(frames.size + contents.size).toBe(0)
  })

  it('a node with no content blobs refuses to keep one, by name', async () => {
    const store = makeStore(false)
    await expect(store.ensureContent(row(), Buffer.from('x'))).rejects.toThrow(
      'keeps no notification content',
    )
    expect(ncTable(world, 'review-sets').size).toBe(0)
  })

  const reviewRow = (recordId: string) =>
    buildReviewSet({
      recordId,
      deviceId: 12,
      subjectTrackId: 't1',
      at: clock,
      width: 10,
      height: 10,
      tracks: [],
      zones: [],
      trail: [],
      now: clock,
    }).row

  it('a content over a full set of review sets drops none of them', async () => {
    const store = makeStore()
    for (let i = 0; i < REVIEW_SET_MAX; i += 1) {
      clock += 1
      await store.ensure(reviewRow(`ev-${i}`), Buffer.from('j'))
    }
    clock += 1
    await store.ensureContent(row('d-late'), Buffer.from('json'))
    expect(frames.size).toBe(REVIEW_SET_MAX)
    expect(contents.size).toBe(1)
    expect(ncTable(world, 'review-sets').size).toBe(REVIEW_SET_MAX + 1)
  }, 60_000)

  it('a review set over a full set of contents drops none of them', async () => {
    const store = makeStore()
    for (let i = 0; i < CONTENT_SET_MAX; i += 1) {
      clock += 1
      await store.ensureContent(row(`d-${i}`), Buffer.from('json'))
    }
    clock += 1
    await store.ensure(reviewRow('ev-late'), Buffer.from('j'))
    expect(contents.size).toBe(CONTENT_SET_MAX)
    expect(frames.size).toBe(1)
  }, 60_000)

  it('past its own cap the oldest content goes with its bytes, the line counts contents only, and a not-ready row stays', async () => {
    const logs: LogLine[] = []
    const store = makeStore(true, logs)
    await store.ensure(reviewRow('ev-old'), Buffer.from('j'))
    // A content being written (or left by a crash): the oldest row of its kind, never the one trimmed.
    const writing = { ...row('d-writing'), ready: false }
    await world.records.kind(ncDurableRecordKinds['review-sets']).put({
      id: writing.id,
      data: { expiresAt: writing.expiresAt, createdAt: writing.createdAt, row: writing },
    })
    clock += 1
    const oldest = row('d-0')
    await store.ensureContent(oldest, Buffer.from('json'))
    for (let i = 1; i < CONTENT_SET_MAX; i += 1) {
      clock += 1
      await store.ensureContent(row(`d-${i}`), Buffer.from('json'))
    }
    const table = ncTable(world, 'review-sets')
    expect(table.has(writing.id)).toBe(true)
    expect(table.has(oldest.id)).toBe(false)
    expect(contents.has(oldest.id)).toBe(false)
    expect(contents.size).toBe(CONTENT_SET_MAX - 1)
    expect(frames.size).toBe(1)
    const lines = logs.filter((l) => l.message.includes('over the cap'))
    expect(lines.map((l) => [l.message, l.extras])).toEqual([
      [
        'notification contents over the cap: the oldest were dropped',
        { meta: { dropped: 1, cap: CONTENT_SET_MAX } },
      ],
    ])
  }, 60_000)

  it('group posts past their own share drop posts alone: never the content of the centre', async () => {
    const logs: LogLine[] = []
    const store = makeStore(true, logs)
    const alarm = row('d-alarm')
    await store.ensureContent(alarm, Buffer.from('json'))
    const posts = Array.from({ length: CONTENT_SET_POSTS_MAX + 3 }, (_, i) =>
      row(groupPostDeliveryId(`p-${i}`)),
    )
    for (const post of posts) {
      clock += 1
      await store.ensureContent({ ...post, createdAt: clock }, Buffer.from('json'))
    }
    expect(contents.has(alarm.id)).toBe(true)
    expect(contents.size).toBe(1 + CONTENT_SET_POSTS_MAX)
    expect(posts.map(({ id }) => contents.has(id)).lastIndexOf(false)).toBe(2)
    expect(logs.find((l) => l.message.includes('over the cap'))).toMatchObject({
      message: 'group post contents over the cap: the oldest were dropped',
    })
  }, 60_000)

  it('the centre past its own share drops no group post', async () => {
    const store = makeStore()
    const post = row(groupPostDeliveryId('p'))
    await store.ensureContent(post, Buffer.from('json'))
    for (let i = 0; i <= CONTENT_SET_MAX; i += 1) {
      clock += 1
      await store.ensureContent(row(`d-${i}`), Buffer.from('json'))
    }
    expect(contents.has(post.id)).toBe(true)
    expect(contents.size).toBe(1 + CONTENT_SET_MAX)
  }, 60_000)

  it('a node with no content blobs leaves an expired content row in place and says so: its bytes are not orphaned', async () => {
    const built = row()
    await makeStore().ensureContent(built, Buffer.from('json'))
    clock += REVIEW_SET_TTL_MS + 1
    const logs: LogLine[] = []
    expect(await makeStore(false, logs).prune()).toBe(0)
    expect(ncTable(world, 'review-sets').has(built.id)).toBe(true)
    expect(contents.has(built.id)).toBe(true)
    expect(logs.map((l) => l.message)).toContain(
      'notification content not removed: this node has no content store',
    )
    // The node that has the store removes both.
    expect(await makeStore().prune()).toBe(1)
    expect(contents.size).toBe(0)
  })
})
