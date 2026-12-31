/**
 * The discarded-track recorder, its store and its retention (planning#1377),
 * against the real records engine in memory. The reduction itself is pinned by
 * `discard-reduction.spec.ts`; this is what is DONE with each decision.
 */
import type { DiscardedTrack, IScopedLogger, Track, TrackZoneFilter } from '@dominevo/types'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { DISCARD_MAX_PER_DEVICE } from '../birth/discard-reduction.js'
import { DiscardedTrackRecorder, type DiscardOffer } from '../birth/discarded-track-recorder.js'
import { DiscardedTrackFacade } from '../discarded-track-facade.js'
import { DiscardedTrackStore, discardedRecordId } from '../store/discarded-track-store.js'
import { DISCARDED_TRACK_OWNER_KIND, type MediaPutInput } from '../store/media-store.js'
import { makeAnalyticsRecords } from './fake-records.js'

const DEVICE = 101
const NOW = 5_000_000
const MIN = 60_000
const DAY = 24 * 60 * MIN

let jpeg: Buffer

beforeAll(async () => {
  jpeg = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .toBuffer()
})

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

function track(trackId: string, lastSeen: number, deviceId = DEVICE): Track {
  return {
    trackId,
    deviceId,
    className: 'person',
    firstSeen: lastSeen - 1_000,
    lastSeen,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'new',
    active: true,
  }
}

function offer(trackId: string, overrides: Partial<DiscardOffer> = {}): DiscardOffer {
  return {
    deviceId: DEVICE,
    track: track(trackId, NOW),
    box: { x: 300, y: 200, w: 40, h: 80 },
    frameWidth: 640,
    frameHeight: 480,
    reason: 'scored-below-threshold',
    bestScore: 0.3,
    appliedMinConfidence: 0.4,
    decidedAtMs: NOW,
    keyFrame: jpeg,
    ...overrides,
  }
}

async function harness(wasNotified: (trackId: string) => boolean = () => false) {
  const world = await makeAnalyticsRecords()
  const store = DiscardedTrackStore.of(world.records)
  const puts: MediaPutInput[] = []
  const deleted: string[] = []
  const log = logger()
  const recorder = new DiscardedTrackRecorder({
    store: () => store,
    mediaStore: () => ({
      put: async (input: MediaPutInput) => {
        puts.push(input)
        return puts.length
      },
      deleteForOwner: async (_kind, ids) => {
        deleted.push(...ids)
        return ids.length
      },
    }),
    wasNotified: async (_deviceId, trackId) => wasNotified(trackId),
    logger: log,
  })
  return { store, recorder, puts, deleted, log }
}

describe('DiscardedTrackRecorder', () => {
  it('stores a near miss with keyFrame and keyFrameSmall owned by the discarded record', async () => {
    const h = await harness()
    h.recorder.offer(offer('t1'))
    await h.recorder.idle()
    const row = await h.store.get(DEVICE, 't1')
    expect(row).toMatchObject({
      trackId: 't1',
      active: false,
      discard: {
        reason: 'scored-below-threshold',
        notified: false,
        collapsedCount: 1,
        cell: '4:4',
      },
    })
    expect(h.puts.map((p) => [p.ownerKind, p.ownerId, p.kind])).toEqual([
      [DISCARDED_TRACK_OWNER_KIND, 't1', 'keyFrame'],
      [DISCARDED_TRACK_OWNER_KIND, 't1', 'keyFrameSmall'],
    ])
  })

  it('leaves no record and no media for a far-below suppression nobody was told about', async () => {
    const h = await harness()
    h.recorder.offer(offer('t1', { bestScore: 0.05 }))
    await h.recorder.idle()
    expect(await h.store.get(DEVICE, 't1')).toBeNull()
    expect(h.puts).toEqual([])
    expect(h.log.info).toHaveBeenCalledWith(
      'discarded track not kept',
      expect.objectContaining({
        tags: { deviceId: DEVICE },
        meta: expect.objectContaining({ why: 'far-below' }),
      }),
    )
  })

  it('always stores a notified suppression, however far below the bar', async () => {
    const h = await harness((trackId) => trackId === 't1')
    h.recorder.offer(offer('t1', { bestScore: undefined, reason: 'no-detection' }))
    await h.recorder.idle()
    const row = await h.store.get(DEVICE, 't1')
    expect(row?.discard.notified).toBe(true)
  })

  it('a failing notification read changes nothing: the normal rules apply, stored as not notified, and the failure is logged (D49)', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    const log = logger()
    const recorder = new DiscardedTrackRecorder({
      store: () => store,
      mediaStore: () => null,
      wasNotified: async () => {
        throw new Error('outbox unreadable')
      },
      logger: log,
    })
    // A far-below score is dropped by the near-miss rule, as without the failure.
    recorder.offer(offer('far', { bestScore: 0.01 }))
    // A near miss is kept, and never as notified.
    recorder.offer(offer('near', { bestScore: 0.3, box: { x: 10, y: 10, w: 40, h: 80 } }))
    await recorder.idle()
    expect(await store.get(DEVICE, 'far')).toBeNull()
    expect((await store.get(DEVICE, 'near'))?.discard.notified).toBe(false)
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('notification read failed'),
      expect.objectContaining({
        tags: { deviceId: DEVICE },
        meta: expect.objectContaining({ error: 'outbox unreadable' }),
      }),
    )
  })

  it('collapses a repeat of the same class and cell into one record, keeping the better picture', async () => {
    const h = await harness()
    h.recorder.offer(offer('t1', { bestScore: 0.28 }))
    h.recorder.offer(
      offer('t2', { bestScore: 0.35, decidedAtMs: NOW + MIN, track: track('t2', NOW + MIN) }),
    )
    h.recorder.offer(
      offer('t3', {
        bestScore: 0.26,
        decidedAtMs: NOW + 2 * MIN,
        track: track('t3', NOW + 2 * MIN),
      }),
    )
    await h.recorder.idle()
    expect(await h.store.get(DEVICE, 't2')).toBeNull()
    expect(await h.store.get(DEVICE, 't3')).toBeNull()
    const row = await h.store.get(DEVICE, 't1')
    expect(row?.discard.collapsedCount).toBe(3)
    expect(row?.lastSeen).toBe(NOW + 2 * MIN)
    expect(row?.discard.bestScore).toBe(0.35)
    // keyFrame (+ small) written for t1, replaced once by t2, not by t3.
    const keyFrames = h.puts.filter((p) => p.kind === 'keyFrame')
    expect(keyFrames).toHaveLength(2)
    expect(h.puts.every((p) => p.ownerId === 't1')).toBe(true)
  })

  it('a record outside the collapse window starts its own', async () => {
    const h = await harness()
    h.recorder.offer(offer('t1'))
    h.recorder.offer(
      offer('t2', { decidedAtMs: NOW + 11 * MIN, track: track('t2', NOW + 11 * MIN) }),
    )
    await h.recorder.idle()
    expect(await h.store.get(DEVICE, 't1')).not.toBeNull()
    expect(await h.store.get(DEVICE, 't2')).not.toBeNull()
  })

  it('never throws and names the failure when a write fails', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    const log = logger()
    const recorder = new DiscardedTrackRecorder({
      store: () => ({
        recentFor: async () => {
          throw new Error('disk gone')
        },
        get: (deviceId, trackId) => store.get(deviceId, trackId),
        put: (record) => store.put(record),
        trim: (deviceId) => store.trim(deviceId),
      }),
      mediaStore: () => null,
      wasNotified: async () => false,
      logger: log,
    })
    expect(() => recorder.offer(offer('t1'))).not.toThrow()
    await recorder.idle()
    expect(log.warn).toHaveBeenCalledWith(
      'discarded track not kept — the write failed',
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })
})

async function seed(
  store: DiscardedTrackStore,
  trackId: string,
  lastSeen: number,
  discard: Partial<DiscardedTrack['discard']> = {},
): Promise<void> {
  await store.put({
    ...track(trackId, lastSeen),
    active: false,
    discard: {
      reason: 'scored-below-threshold',
      decidedAt: lastSeen,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
      ...discard,
    },
  })
}

describe('DiscardedTrackStore retention', () => {
  it('ages a plain record on the discarded window and a notified or was-real one on the track window', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    const old = NOW - 10 * DAY
    await seed(store, 'plain', old)
    await seed(store, 'notified', old, { notified: true })
    await seed(store, 'real', old, { label: 'was-real', labelledAt: NOW })
    await seed(store, 'fresh', NOW - DAY)

    // Track window 30 days, discarded window 7: only `plain` is past its window.
    const removed = await store.sweep({
      deviceId: DEVICE,
      trackCutoffMs: NOW - 30 * DAY,
      discardedCutoffMs: NOW - 7 * DAY,
      labelledCutoffMs: NOW - 90 * DAY,
    })
    expect(removed).toEqual(['plain'])
    expect(await store.get(DEVICE, 'notified')).not.toBeNull()
    expect(await store.get(DEVICE, 'real')).not.toBeNull()

    // Track window shrinks to 5 days: the notified one follows it out; the labelled one stays.
    const later = await store.sweep({
      deviceId: DEVICE,
      trackCutoffMs: NOW - 5 * DAY,
      discardedCutoffMs: null,
      labelledCutoffMs: NOW - 90 * DAY,
    })
    expect(later).toEqual(['notified'])
    expect(await store.get(DEVICE, 'fresh')).not.toBeNull()
  })

  it('a null cutoff keeps its class forever', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 'plain', NOW - 400 * DAY)
    expect(
      await store.sweep({
        deviceId: DEVICE,
        trackCutoffMs: NOW,
        discardedCutoffMs: null,
        labelledCutoffMs: NOW,
      }),
    ).toEqual([])
  })

  it('labelling a record moves it onto the track window', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 'plain', NOW - 10 * DAY)
    const labelled = await store.setLabel(DEVICE, 'plain', 'was-real', NOW)
    expect(labelled?.discard).toMatchObject({ label: 'was-real', labelledAt: NOW })
    expect(
      await store.sweep({
        deviceId: DEVICE,
        trackCutoffMs: NOW - 30 * DAY,
        discardedCutoffMs: NOW - 7 * DAY,
        labelledCutoffMs: NOW - 90 * DAY,
      }),
    ).toEqual([])
    const cleared = await store.setLabel(DEVICE, 'plain', null, NOW)
    expect(cleared?.discard.label).toBeUndefined()
    expect(await store.setLabel(DEVICE, 'missing', 'was-real', NOW)).toBeNull()
  })

  it('holds non-notified records to the per-camera cap, oldest out, never touching a notified one', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 'keep-me', 1, { notified: true })
    for (let i = 0; i < DISCARD_MAX_PER_DEVICE + 3; i += 1) {
      await seed(store, `p${i}`, 1_000 + i)
    }
    const removed = await store.trim(DEVICE)
    expect([...removed].toSorted()).toEqual(['p0', 'p1', 'p2'])
    expect(await store.get(DEVICE, 'keep-me')).not.toBeNull()
    expect(await store.get(DEVICE, 'p3')).not.toBeNull()
  })

  it('does not count a labelled record toward the cap: it is retrain data', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 'real', 1)
    await seed(store, 'fine', 2)
    await store.setLabel(DEVICE, 'real', 'was-real', NOW)
    await store.setLabel(DEVICE, 'fine', 'correct-discard', NOW)
    for (let i = 0; i < DISCARD_MAX_PER_DEVICE; i += 1) await seed(store, `p${i}`, 1_000 + i)
    expect(await store.trim(DEVICE)).toEqual([])
    await seed(store, 'one-more', 5_000)
    expect(await store.trim(DEVICE)).toEqual(['p0'])
    expect(await store.get(DEVICE, 'real')).not.toBeNull()
    expect(await store.get(DEVICE, 'fine')).not.toBeNull()
  })

  it('filters by zone on the trajectory, and lets a record of unknown frame size pass', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    const at = (trackId: string, x: number, frame: boolean): DiscardedTrack => ({
      ...track(trackId, NOW),
      active: false,
      ...(frame ? { frameWidth: 640, frameHeight: 480 } : {}),
      positions: [{ x, y: 240, bbox: { x: x - 20, y: 200, w: 40, h: 80 }, timestamp: NOW }],
      discard: { reason: 'x', decidedAt: NOW, notified: false, collapsedCount: 1, cell: '0:0' },
    })
    await store.put(at('left', 100, true))
    await store.put(at('right', 540, true))
    await store.put(at('unknown', 540, false))
    const rightHalf: TrackZoneFilter = { kind: 'rect', x: 0.6, y: 0, width: 0.4, height: 1 }
    const ids = (await store.list({ deviceId: DEVICE, limit: 10, zone: rightHalf }))
      .map((t) => t.trackId)
      .toSorted()
    expect(ids).toEqual(['right', 'unknown'])

    // Both reads of the cap take the same zone.
    const facade = new DiscardedTrackFacade({
      store: () => store,
      mediaStore: () => null,
      eventMediaPathPrefix: () => '',
      zoneCatalogue: () => null,
      now: () => NOW,
      picture: () => null,
      gateSettings: async () => ({ enabled: true, minConfidence: 0.4 }),
      logger: logger(),
    })
    const listed = await facade.listDiscardedTracks({ deviceId: DEVICE, zone: rightHalf })
    expect(listed.map((t) => t.trackId).toSorted()).toEqual(['right', 'unknown'])
    const page = await facade.listRecentDiscardedTracks({
      deviceIds: [DEVICE],
      limit: 10,
      zone: rightHalf,
    })
    expect(page.tracks.map((t) => t.trackId).toSorted()).toEqual(['right', 'unknown'])
  })

  it("removes a camera's records and reports the ids so the media can follow", async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 'a', NOW)
    await store.put({
      ...track('b', NOW, 202),
      active: false,
      discard: { reason: 'x', decidedAt: NOW, notified: false, collapsedCount: 1, cell: '0:0' },
    })
    expect(await store.removeDevice(DEVICE)).toEqual(['a'])
    expect(await store.get(202, 'b')).not.toBeNull()
    expect([...(await store.countByDevice())]).toEqual([[202, 1]])
  })

  it('keys a record by camera and track', () => {
    expect(discardedRecordId(101, 't')).toBe('101:t')
  })
})

describe('DiscardedTrackRecorder and a repeat with no key frame', () => {
  it('counts it and keeps the score, reason, picture and box that belong together', async () => {
    const h = await harness()
    const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }
    h.recorder.offer(offer('t1', { pictureBox: box }))
    await h.recorder.idle()
    h.recorder.offer(
      offer('t2', { bestScore: 0.38, reason: 'below-detector-floor', keyFrame: null }),
    )
    await h.recorder.idle()
    expect((await h.store.get(DEVICE, 't1'))?.discard).toMatchObject({
      collapsedCount: 2,
      bestScore: 0.3,
      reason: 'scored-below-threshold',
      pictureBox: box,
      barRaisedBy: 0,
    })
  })
})

describe('DiscardedTrackRecorder and a labelled record', () => {
  it('counts a repeat on it and changes neither its score nor its picture', async () => {
    const h = await harness()
    h.recorder.offer(offer('t1', { pictureBox: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } }))
    await h.recorder.idle()
    await h.store.setLabel(DEVICE, 't1', 'was-real', NOW)
    const pictures = h.puts.length
    h.recorder.offer(offer('t2', { bestScore: 0.38 }))
    await h.recorder.idle()
    expect((await h.store.get(DEVICE, 't1'))?.discard).toMatchObject({
      collapsedCount: 2,
      bestScore: 0.3,
      pictureBox: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 },
    })
    expect(h.puts).toHaveLength(pictures)
  })
})
