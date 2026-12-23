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
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { buildContentSet, ContentSetRowSchema, isContentSetId } from '../content-set.js'
import { buildReviewSet, REVIEW_SET_TTL_MS } from '../review-set.js'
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

function makeStore(withContent = true): NcReviewSetStore {
  return new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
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
})
