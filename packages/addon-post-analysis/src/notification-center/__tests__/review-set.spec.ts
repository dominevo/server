/** planning#1499: the review set is built once per (record, camera, subject) from what the send saw. */
import { describe, expect, it } from 'vitest'
import type { NcTrackAtInstant } from '../notification-image.js'
import {
  buildReviewSet,
  reviewSetIdOf,
  reviewSetKey,
  type BuildReviewSetInput,
} from '../review-set.js'

const track = (trackId: string, className: string, x: number): NcTrackAtInstant => ({
  trackId,
  className,
  bbox: { x, y: 0.2, w: 0.1, h: 0.3 },
  confidence: 0.9,
})

const base: BuildReviewSetInput = {
  recordId: 'rec-1',
  deviceId: 12,
  subjectTrackId: 't-subject',
  at: 1_766_480_000_000,
  width: 2560,
  height: 1440,
  tracks: [track('t-other', 'car', 0.6), track('t-subject', 'person', 0.1)],
  zones: [
    {
      id: 'z1',
      name: 'Drive',
      polygon: [
        { x: 0, y: 0.5 },
        { x: 1, y: 0.5 },
        { x: 1, y: 1 },
      ],
    },
  ],
  now: 1_766_480_001_000,
}

describe('buildReviewSet', () => {
  it('puts the subject first and names it', () => {
    const { row, notes } = buildReviewSet(base)
    expect(row.boxes.map((b) => b.trackId)).toEqual(['t-subject', 't-other'])
    expect(row.subjectBoxId).toBe(row.boxes[0]?.localId)
    expect(row.boxes.every((b) => b.answered === null)).toBe(true)
    expect(row.zones[0]?.points).toEqual([
      [0, 0.5],
      [1, 0.5],
      [1, 1],
    ])
    expect(notes).toEqual([])
  })

  it('an unreadable tracks read is its own note, not the same as no tracks', () => {
    const unreadable = buildReviewSet({ ...base, tracks: null })
    const empty = buildReviewSet({ ...base, tracks: [] })
    expect(unreadable.row.boxes).toEqual([])
    expect(unreadable.notes).toEqual(['tracks-unreadable'])
    expect(empty.row.boxes).toEqual([])
    expect(empty.notes).toEqual(['subject-without-box'])
    expect(empty.row.subjectBoxId).toBeNull()
  })

  it('an unreadable zones read is named, and leaves no zones', () => {
    const built = buildReviewSet({ ...base, zones: null })
    expect(built.notes).toEqual(['zones-unreadable'])
    expect(built.row.zones).toEqual([])
  })

  it('the id depends on the key only, so every row of a record finds the same set', () => {
    const a = reviewSetIdOf(reviewSetKey('rec-1', 12, 't-subject'))
    expect(buildReviewSet(base).row.id).toBe(a)
    expect(buildReviewSet({ ...base, now: base.now + 5 }).row.id).toBe(a)
    expect(reviewSetIdOf(reviewSetKey('rec-1', 12, 't-other'))).not.toBe(a)
    expect(reviewSetIdOf(reviewSetKey('rec-1', 13, 't-subject'))).not.toBe(a)
  })
})
