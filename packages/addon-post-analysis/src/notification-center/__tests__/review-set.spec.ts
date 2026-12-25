/** planning#1499: the review set is built once per (record, camera, subject) from what the send saw. */
import { describe, expect, it } from 'vitest'
import type { NcTrackAtInstant } from '../notification-image.js'
import {
  type BuildReviewSetInput,
  buildReviewSet,
  REVIEW_SET_MAX_PATH_POINTS,
  reviewSetIdOf,
  reviewSetKey,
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
  trail: [],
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

  describe('the subject path', () => {
    const at = base.at
    const pos = (dt: number, x: number, y = 0.2) => ({
      timestamp: at + dt,
      bbox: { x, y, w: 0.1, h: 0.3 },
    })

    it('is the trail up to the frame, oldest first, ending at the subject box', () => {
      const { row } = buildReviewSet({
        ...base,
        trail: [pos(-2000, 0.7), pos(-1000, 0.4), pos(400, 0.05)],
      })
      expect(row.path).toEqual([
        [0.75, 0.35],
        [0.45, 0.35],
        [0.15, 0.35],
      ])
    })

    it('is absent with no trail, with one point, and with a trail that starts after the frame', () => {
      for (const trail of [[], [pos(-10, 0.1)], [pos(10, 0.4), pos(20, 0.6)]]) {
        const { row, notes } = buildReviewSet({ ...base, trail })
        expect(row).not.toHaveProperty('path')
        expect(notes).toEqual([])
      }
    })

    it('an unreadable trail is its own note and never blocks the set', () => {
      const { row, notes } = buildReviewSet({ ...base, trail: null })
      expect(notes).toEqual(['trail-unreadable'])
      expect(row).not.toHaveProperty('path')
      expect(row.boxes).toHaveLength(2)
    })

    it('a long trail is thinned to the bound, its two ends kept, four decimals at most', () => {
      const trail = Array.from({ length: 300 }, (_, i) =>
        pos(-300_000 + i * 1000, (i / 300) * 0.8, i % 2 === 0 ? 0.2 : 0.61234567),
      )
      const path = buildReviewSet({ ...base, trail }).row.path ?? []
      expect(path).toHaveLength(REVIEW_SET_MAX_PATH_POINTS)
      expect(path[0]).toEqual([0.05, 0.35])
      expect(path.at(-1)).toEqual([0.15, 0.35])
      expect(path.flat().every((n) => Number(n.toFixed(4)) === n)).toBe(true)
    })
  })

  describe('the path after the picture', () => {
    const now = base.at + 7_000
    const pos = (dt: number, x: number, y = 0.2) => ({
      timestamp: base.at + dt,
      bbox: { x, y, w: 0.1, h: 0.3 },
    })
    const after = (over: Partial<BuildReviewSetInput>) =>
      buildReviewSet({ ...base, now, ...over }).row

    it('goes on from the last point of the path, up to the sending and not past it', () => {
      const row = after({
        trail: [pos(-2000, 0.7), pos(-1000, 0.4), pos(2000, 0.3), pos(6000, 0.5), pos(8000, 0.9)],
      })
      expect(row.path?.at(-1)).toEqual([0.15, 0.35])
      expect(row.pathAfter).toEqual([
        [0.15, 0.35],
        [0.35, 0.35],
        [0.55, 0.35],
      ])
      const boxless = after({
        tracks: [],
        trail: [pos(-2000, 0.7), pos(-1000, 0.4), pos(2000, 0.3)],
      })
      expect(boxless.pathAfter?.[0]).toEqual(boxless.path?.at(-1))
    })

    it('starts at the centre of the subject box when there is no path', () => {
      const row = after({ trail: [pos(500, 0.4), pos(900, 0.6)] })
      expect(row).not.toHaveProperty('path')
      expect(row.pathAfter).toEqual([
        [0.15, 0.35],
        [0.45, 0.35],
        [0.65, 0.35],
      ])
    })

    it('is absent without a later position, without a place to start, and for a subject that stayed', () => {
      const cases: ReadonlyArray<Partial<BuildReviewSetInput>> = [
        { trail: [pos(-2000, 0.7), pos(-1000, 0.4)] },
        { trail: [pos(9000, 0.7)] },
        { trail: null },
        { tracks: [], trail: [pos(500, 0.4), pos(900, 0.6)] },
        { trail: [pos(500, 0.1), pos(900, 0.10001)] },
      ]
      for (const over of cases) expect(after(over)).not.toHaveProperty('pathAfter')
    })

    it('is thinned to the same bound, its two ends kept', () => {
      const trail = Array.from({ length: 300 }, (_, i) => pos((i + 1) * 20, 0.8 - (i / 300) * 0.8))
      const points = after({ trail }).pathAfter ?? []
      expect(points).toHaveLength(REVIEW_SET_MAX_PATH_POINTS)
      expect(points[0]).toEqual([0.15, 0.35])
      expect(points.at(-1)).toEqual([0.0527, 0.35])
    })
  })
})
