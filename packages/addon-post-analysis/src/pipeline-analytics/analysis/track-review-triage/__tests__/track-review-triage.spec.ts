/**
 * `getTrackReviewTriage` (planning#1392): the ranking rules, the walk bounds, the corpus
 * membership and the unknown-is-null contract. Ports answer like the real reads: one camera per
 * page, a page cut by the fan-out budget.
 */
import { TrackReviewTriageInputSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { collectTracks, MAX_TRACKS, PAGE_SIZE } from '../collect.js'
import { type TrackReviewTriagePorts, trackReviewTriage } from '../run.js'
import { loadTrainingMembership } from '../training.js'
import {
  DEFAULT_TRIAGE_OPTIONS,
  detectSignals,
  extractFeatures,
  sample,
  scoreTrack,
  type TriageTrack,
  triageTracks,
} from '../triage.js'

const O = DEFAULT_TRIAGE_OPTIONS
const LIMITS = { maxSuspects: 10, controlSize: 3 }
const NOW = 1_000_000_000

function track(over: Partial<TriageTrack> & { trackId: string }): TriageTrack {
  return {
    deviceId: 1,
    className: 'person',
    firstSeen: 1_000_000,
    lastSeen: 1_010_000,
    totalDistance: 1,
    positions: [],
    ...over,
  }
}

const NO_CONTEXT = { cameraNames: {}, excludeInTraining: false }

describe('triage signals', () => {
  it('flags a label that belongs to another macro class, not one that agrees', () => {
    const wrong = extractFeatures(track({ trackId: 'a', className: 'person', label: 'car' }))
    const right = extractFeatures(track({ trackId: 'a', className: 'vehicle', label: 'car' }))
    expect(detectSignals(wrong, O)).toContain('class-label-mismatch')
    expect(detectSignals(right, O)).not.toContain('class-label-mismatch')
  })

  it('flags confusable labels, weak scores, and very short tracks', () => {
    const s = scoreTrack(
      track({
        trackId: 'a',
        className: 'animal',
        label: 'cat',
        labelScore: 0.4,
        firstSeen: 0,
        lastSeen: 100,
      }),
      O,
    )
    expect(s.signals).toEqual(
      expect.arrayContaining(['suspect-label', 'low-label-score', 'very-short']),
    )
    expect(s.score).toBe(2 + 2 + 1)
  })

  it('flags a person that never moves, but not a moving one', () => {
    const still = extractFeatures(track({ trackId: 'a', totalDistance: 0 }))
    const moving = extractFeatures(track({ trackId: 'b', totalDistance: 2 }))
    expect(detectSignals(still, O)).toContain('static-subject')
    expect(detectSignals(moving, O)).not.toContain('static-subject')
  })

  it('treats an unknown observation count as unknown, not as few', () => {
    const f = extractFeatures(track({ trackId: 'a' }))
    expect(f.observations).toBeNull()
    expect(detectSignals(f, O)).not.toContain('few-observations')
  })

  it('measures the envelope area', () => {
    const f = extractFeatures(
      track({ trackId: 'a', envelope: { minX: 0, minY: 0, maxX: 0.01, maxY: 0.1 } }),
    )
    expect(f.envelopeArea).toBeCloseTo(0.001)
    expect(detectSignals(f, O)).toContain('tiny-subject')
  })
})

describe('triageTracks', () => {
  const suspect = (id: string) =>
    track({
      trackId: id,
      className: 'animal',
      label: 'cat',
      labelScore: 0.3,
      firstSeen: 0,
      lastSeen: 50,
    })
  const clean = (id: string) =>
    track({ trackId: id, className: 'vehicle', label: 'car', labelScore: 0.95 })

  it('ranks suspects by score then recency and caps them', () => {
    const weaker = track({ trackId: 'w', className: 'animal', label: 'cat', labelScore: 0.9 })
    const r = triageTracks(
      [weaker, suspect('s1'), clean('c1')],
      { ...O, minScore: 2 },
      { maxSuspects: 1, controlSize: 5 },
      () => 0,
      NO_CONTEXT,
    )
    expect(r.suspectCount).toBe(2)
    expect(r.suspects.map((s) => s.features.trackId)).toEqual(['s1'])
  })

  it('draws the control sample only from non-suspects, without duplicates', () => {
    const tracks = [suspect('s'), ...['a', 'b', 'c', 'd', 'e'].map(clean)]
    const r = triageTracks(tracks, O, LIMITS, () => 0.5, NO_CONTEXT)
    const ids = r.control.map((c) => c.features.trackId)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
    expect(ids).not.toContain('s')
  })

  it('ignores duplicates and synthetic sensor tracks', () => {
    const r = triageTracks(
      [clean('a'), clean('a'), { ...clean('b'), source: 'sensor' }],
      O,
      LIMITS,
      () => 0,
      NO_CONTEXT,
    )
    expect(r.examined).toBe(1)
  })

  it('samples deterministically for a fixed random source', () => {
    const items = [1, 2, 3, 4, 5, 6]
    expect(sample(items, 3, () => 0.25)).toEqual(sample(items, 3, () => 0.25))
    expect(sample(items, 99, () => 0)).toHaveLength(6)
  })

  describe('training membership and camera names', () => {
    // class/label mismatch (3) alone reaches the default suspect bar.
    const mk = (id: string, deviceId = 1) =>
      track({ trackId: id, deviceId, className: 'person', label: 'car' })
    const training = {
      byTrack: new Map([['curated', ['review-a']]]),
      truncated: false,
      framesRead: 1,
    }

    it('skips suspects already in the corpus, counts them, and names the camera', () => {
      const r = triageTracks([mk('curated'), mk('fresh', 2)], O, LIMITS, () => 0.5, {
        cameraNames: { 1: 'Garage', 2: 'Porch' },
        training,
        excludeInTraining: true,
      })
      expect(r.suspects.map((s) => s.features.trackId)).toEqual(['fresh'])
      expect(r.skippedInTraining).toBe(1)
      expect(r.suspects[0]?.cameraName).toBe('Porch')
      expect(r.suspects[0]?.inTraining).toBeNull()
    })

    it('keeps them, marked, when excludeInTraining is false', () => {
      const r = triageTracks([mk('curated')], O, LIMITS, () => 0.5, {
        cameraNames: {},
        training,
        excludeInTraining: false,
      })
      expect(r.suspects[0]?.inTraining).toEqual({ collections: ['review-a'] })
      expect(r.skippedInTraining).toBe(0)
    })

    it('says few-observations is not evaluated when no row carries positions', () => {
      const r = triageTracks([mk('a')], O, LIMITS, () => 0.5, NO_CONTEXT)
      expect(r.signalsNotEvaluated).toEqual(['few-observations'])
    })
  })
})

/** Serves like the real store: a page is min(limit, floor(2000 / deviceCount)) rows. */
function trackPorts(cameraIds: readonly number[], perCamera: number) {
  const FANOUT_BUDGET = 2000
  return {
    listCameras: async () => cameraIds.map((id) => ({ id, name: `c${id}` })),
    listRecentTracks: async (q: { deviceIds: number[]; limit: number; cursor?: string }) => {
      const size = Math.min(q.limit, Math.floor(FANOUT_BUDGET / q.deviceIds.length))
      const device = q.deviceIds[0] ?? 0
      const offset = q.cursor === undefined ? 0 : Number(q.cursor)
      const take = Math.min(size, perCamera - offset)
      const tracks = Array.from({ length: take }, (_, i) =>
        track({ trackId: `${device}-${offset + i}`, deviceId: device }),
      )
      const end = offset + take
      return { tracks, nextCursor: end < perCamera ? String(end) : null }
    },
  }
}

describe('collectTracks', () => {
  const ids = Array.from({ length: 32 }, (_, i) => i + 1)
  const base = { hours: 72, now: NOW }

  it('reads a 10k-track window on 32 cameras whole (page size is the server ceiling)', async () => {
    const out = await collectTracks(trackPorts(ids, 320), base)
    expect(out.tracks).toHaveLength(10_240)
    expect(out.truncated).toBe(false)
    expect(out.camerasComplete).toBe(32)
  })

  it('stops at the track bound and says which bound hit', async () => {
    const out = await collectTracks(trackPorts(ids, 5000), base)
    expect(out.truncated).toBe(true)
    expect(out.truncatedBy).toBe('max-tracks')
    expect(out.tracks.length).toBeGreaterThanOrEqual(MAX_TRACKS)
    expect(out.tracks.length).toBeLessThan(MAX_TRACKS + 32 * PAGE_SIZE)
  })

  it('stops at the wall-time bound', async () => {
    let t = 0
    const out = await collectTracks(trackPorts(ids, 320), {
      ...base,
      maxWalkMs: 10,
      clock: () => (t += 5),
    })
    expect(out.truncated).toBe(true)
    expect(out.truncatedBy).toBe('max-wall-time')
  })
})

describe('loadTrainingMembership', () => {
  it('maps tracks to collection names in one corpus read, not one call per track', async () => {
    let reads = 0
    const m = await loadTrainingMembership({
      listCollections: async () => [{ id: 'c1', name: 'review-a' }],
      listCorpusPage: async () => {
        reads += 1
        return {
          frames: [
            { trackId: 't1', collectionIds: ['c1'] },
            { trackId: 't2', collectionIds: [] },
          ],
          total: 2,
        }
      },
    })
    expect(m.byTrack.get('t1')).toEqual(['review-a'])
    expect(m.byTrack.get('t2')).toEqual([])
    expect(m.byTrack.has('t3')).toBe(false)
    expect(reads).toBe(1)
  })
})

describe('trackReviewTriage', () => {
  const wrongClass = track({ trackId: 'wrong', className: 'person', label: 'car', deviceId: 1 })
  const curated = track({ trackId: 'curated', className: 'person', label: 'car', deviceId: 1 })
  const ports = (over: Partial<TrackReviewTriagePorts> = {}): TrackReviewTriagePorts => ({
    listCameras: async () => [{ id: 1, name: 'Garage' }],
    listRecentTracks: async () => ({ tracks: [wrongClass, curated], nextCursor: null }),
    listCollections: async () => [{ id: 'c1', name: 'review-a' }],
    listCorpusPage: async () => ({
      frames: [{ trackId: 'curated', collectionIds: ['c1'] }],
      total: 1,
    }),
    ...over,
  })
  const clock = { now: () => NOW, random: () => 0.5 }

  it('ranks suspects with the camera name, skips those already in training and says so', async () => {
    const r = await trackReviewTriage(ports(), { hours: 24 }, clock)
    expect(r.suspects.map((s) => s.features.trackId)).toEqual(['wrong'])
    expect(r.suspects[0]?.cameraName).toBe('Garage')
    expect(r.skippedInTraining).toBe(1)
    expect(r.training).toEqual({ read: true, framesRead: 1, unreadable: null })
    expect(r.window).toEqual({ hours: 24, cameras: 1 })
    expect(r.warning).toBeNull()
  })

  it('an unreadable corpus is named, nothing is skipped, and inTraining is unknown not clean', async () => {
    const r = await trackReviewTriage(
      ports({
        listCorpusPage: async () => {
          throw new Error('corpus offline')
        },
      }),
      {},
      clock,
    )
    expect(r.training).toEqual({ read: false, framesRead: null, unreadable: 'corpus offline' })
    expect(r.skippedInTraining).toBe(0)
    expect(r.suspects.map((s) => s.features.trackId).toSorted()).toEqual(['curated', 'wrong'])
  })

  it('requested ids that are not enabled cameras are named, not dropped silently', async () => {
    const r = await trackReviewTriage(ports(), { deviceIds: [1, 77, 78] }, clock)
    expect(r.skippedDeviceIds).toEqual([77, 78])
    expect(r.window.cameras).toBe(1)
    const none = await trackReviewTriage(ports(), { deviceIds: [77] }, clock)
    expect(none.window.cameras).toBe(0)
    expect(none.skippedDeviceIds).toEqual([77])
  })

  it('the input schema bounds the lists and the window', () => {
    expect(TrackReviewTriageInputSchema.safeParse({ hours: 400 }).success).toBe(false)
    expect(
      TrackReviewTriageInputSchema.safeParse({
        deviceIds: Array.from({ length: 201 }, (_, i) => i),
      }).success,
    ).toBe(false)
    expect(TrackReviewTriageInputSchema.safeParse({ classes: Array(51).fill('x') }).success).toBe(
      false,
    )
    expect(
      TrackReviewTriageInputSchema.safeParse({ suspectLabels: Array(51).fill('x') }).success,
    ).toBe(false)
    expect(TrackReviewTriageInputSchema.safeParse({ hours: 72, deviceIds: [1] }).success).toBe(true)
  })

  it('a partial walk puts the warning first and names the bound', async () => {
    const many = Array.from({ length: 40 }, (_, i) => i + 1)
    const r = await trackReviewTriage(
      { ...ports(), ...trackPorts(many, 5000) },
      { hours: 72 },
      clock,
    )
    expect(r.fetched.truncated).toBe(true)
    expect(r.fetched.truncatedBy).toBe('max-tracks')
    expect(r.warning).toContain('PARTIAL RESULT')
  })

  it('a failed track read fails the call: a ranking over nothing must not read as no suspects', async () => {
    await expect(
      trackReviewTriage(
        ports({
          listRecentTracks: async () => {
            throw new Error('store busy')
          },
        }),
        {},
        clock,
      ),
    ).rejects.toThrow('store busy')
  })
})
