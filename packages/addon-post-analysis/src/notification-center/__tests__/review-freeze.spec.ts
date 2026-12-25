/**
 * planning#1499: a set frozen without the subject's path says why, with the numbers that tell the
 * causes apart; a set with a path says nothing.
 *
 * Disarm: drop the line in `freezeReviewSet` -> every "says why" case fails; build the set with the
 * picture's instant for `now` -> the path after the picture is missing; test `nodes === 0` for the
 * placeholders -> `did-not-move`.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import type { NcOutboxEntry } from '../outbox.js'
import { freezeReviewSet, type ReviewFreezeDeps } from '../review-freeze.js'
import type { ReviewSetRow } from '../review-set.js'
import type { NcSubjectTrailPoint } from '../trigger-zone-still.js'

const T0 = 1_800_000_000_000
const SENT = T0 + 7_000

const pos = (dt: number, x: number): NcSubjectTrailPoint => ({
  timestamp: T0 + dt,
  bbox: { x, y: 0.2, w: 0.1, h: 0.3 },
})

const ENTRY: NcOutboxEntry = {
  id: 'rule-1:ev-1:tgt-1',
  ruleId: 'rule-1',
  targetId: 'tgt-1',
  deviceId: 101,
  recordKind: 'object-event',
  recordId: 'ev-1',
  trackId: 'trk-1',
  status: 'pending',
  attempts: 0,
  nextAttemptAt: 0,
  createdAt: T0,
  updatedAt: T0,
  payload: {
    ruleName: 'Animal at gate',
    delivery: 'immediate',
    priority: 3,
    media: 'best',
    subject: {
      deviceId: 101,
      trackId: 'trk-1',
      eventId: 'ev-1',
      className: 'animal',
      zones: [],
      timestamp: T0,
    },
  },
}

async function freeze(
  getSubjectTrail: ReviewFreezeDeps['getSubjectTrail'],
  bbox: NcSubjectTrailPoint['bbox'] = { x: 0.4, y: 0.2, w: 0.1, h: 0.3 },
) {
  const logs: LogLine[] = []
  const rows: ReviewSetRow[] = []
  const bytes = await sharp({
    create: { width: 64, height: 36, channels: 3, background: '#333' },
  })
    .jpeg()
    .toBuffer()
  const id = await freezeReviewSet(
    {
      logger: makeRecordingLogger(logs),
      reviewSets: {
        ensure: async (row) => {
          rows.push(row)
          return { row, created: true }
        },
      },
      getTracksAt: async () => [{ trackId: 'trk-1', className: 'animal', bbox }],
      getZones: async () => [],
      ...(getSubjectTrail === undefined ? {} : { getSubjectTrail }),
      now: () => SENT,
    },
    { entry: ENTRY, source: { bytes, timestamp: T0, annotated: false }, cameraDeviceId: 101 },
  )
  expect(id).not.toBeNull()
  return { row: rows[0], absent: logs.filter((l) => l.message === 'review set without a path') }
}

describe('freezeReviewSet: the path', () => {
  it('keeps the path after the picture up to the sending, and says nothing when both parts are there', async () => {
    const { row, absent } = await freeze(async () => [
      pos(-2000, 0.1),
      pos(0, 0.4),
      pos(3000, 0.6),
      pos(6000, 0.8),
      pos(9000, 0.9),
    ])
    expect(row?.path?.at(-1)).toEqual([0.45, 0.35])
    expect(row?.pathAfter).toEqual([
      [0.45, 0.35],
      [0.65, 0.35],
      [0.85, 0.35],
    ])
    expect(absent).toEqual([])
  })

  it('positions that were all whole-frame placeholders are not localised, though the box is a point', async () => {
    const whole = (dt: number): NcSubjectTrailPoint => ({
      timestamp: T0 + dt,
      bbox: { x: 0, y: 0, w: 1, h: 1 },
    })
    const { row, absent } = await freeze(async () => [whole(-900), whole(-400)])
    expect(row).not.toHaveProperty('path')
    expect(absent[0]?.extras).toMatchObject({
      meta: { reason: 'not-localised', positionsBefore: 2, nodes: 1 },
    })
    const mixed = await freeze(async () => [whole(-900), pos(-400, 0.4)])
    expect(mixed.absent[0]?.extras).toMatchObject({ meta: { reason: 'did-not-move' } })
    // The box on the picture is a placeholder too: it is not one of the positions before it.
    const wholeBox = await freeze(async () => [pos(-400, 0.4)], { x: 0, y: 0, w: 1, h: 1 })
    expect(wholeBox.absent[0]?.extras).toMatchObject({
      meta: { reason: 'did-not-move', positionsBefore: 1 },
    })
  })

  it('a picture taken on the first position says so, with the camera, the instant and the counts', async () => {
    const { row, absent } = await freeze(async () => [pos(-122, 0.4), pos(500, 0.6), pos(900, 0.7)])
    expect(row).not.toHaveProperty('path')
    expect(row?.pathAfter).toHaveLength(3)
    expect(absent).toHaveLength(1)
    expect(absent[0]?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: {
        reason: 'did-not-move',
        pictureAfterTrackStartMs: 122,
        positionsBefore: 1,
        nodes: 1,
        eventId: 'ev-1',
      },
    })
  })

  it('tells apart no positions, positions only after the picture, and a read that failed', async () => {
    const none = await freeze(async () => [])
    expect(none.absent[0]?.extras).toMatchObject({
      meta: {
        reason: 'no-positions',
        pictureAfterTrackStartMs: null,
        positionsBefore: 0,
        nodes: 0,
      },
    })
    const late = await freeze(async () => [pos(40, 0.4), pos(900, 0.7)])
    expect(late.absent[0]?.extras).toMatchObject({
      meta: { reason: 'no-position-before', pictureAfterTrackStartMs: -40, positionsBefore: 0 },
    })
    const failed = await freeze(async () => {
      throw new Error('store down')
    })
    expect(failed.absent[0]?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: { reason: 'trail-unreadable' },
    })
  })
})
