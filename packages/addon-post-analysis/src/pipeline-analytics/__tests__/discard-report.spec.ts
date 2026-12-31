/**
 * The discarded-track report, the labelling queue and "it was real" feeding the retraining set
 * (planning#1377), over the real record store and the real retrain frame store.
 */
import type { DiscardedTrack, MediaFileRef } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DISCARD_MAX_PER_DEVICE } from '../birth/discard-reduction.js'
import { DiscardedTrackFacade } from '../discarded-track-facade.js'
import { DiscardPicture, releaseDiscardPictures } from '../retrain/discard-picture.js'
import { RetrainAnnotationStore } from '../retrain/retrain-annotation-store.js'
import { RetrainFrameStore } from '../retrain/retrain-frame-store.js'
import { RetrainService } from '../retrain/retrain-service.js'
import {
  DISCARD_LABELLED_KEEP_MS,
  DISCARD_LABELLED_MAX_PER_DEVICE,
  DiscardedTrackStore,
} from '../store/discarded-track-store.js'
import { makeAnalyticsWorld } from './fake-records.js'
import { makeSilentLogger } from './test-helpers.js'

const NOW = 1_800_000_000_000
const DAY = 86_400_000
const CAMERA = 101

function jpeg(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x40, 0x01, 0x40, 0x03, 0x01, 0x11, 0x00, 0x02,
    0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
  ])
}

function record(
  trackId: string,
  discard: Partial<DiscardedTrack['discard']> = {},
  deviceId = CAMERA,
  lastSeen = NOW,
): DiscardedTrack {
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
    active: false,
    discard: {
      reason: 'below-detector-floor',
      decidedAt: lastSeen,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
      bestScore: 0.36,
      appliedMinConfidence: 0.4,
      pictureBox: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      ...discard,
    },
  }
}

async function harness() {
  const { world, ledgers } = await makeAnalyticsWorld()
  const logger = makeSilentLogger()
  const collected = new Set<string>()
  const failing = { box: false, remove: false }
  let picture: DiscardPicture | null = null
  const store = DiscardedTrackStore.of(world.records, (removed) =>
    releaseDiscardPictures(picture, removed, logger),
  )
  const noPicture = new Set<string>()
  const unreadable = new Set<number>()
  const gates = new Map<number, { enabled: boolean; minConfidence: number }>()
  const blobs = new Map<string, Buffer>()
  const listInfoByOwner = async (
    _kind: string,
    ownerId: string,
  ): Promise<readonly MediaFileRef[]> =>
    noPicture.has(ownerId)
      ? []
      : [{ mediaId: ownerId.length + 500, kind: 'keyFrame', sizeBytes: 23, timestamp: NOW }]
  const frames = new RetrainFrameStore({
    frameLedger: ledgers.retrainFrames,
    storage: {
      write: async ({ relativePath, data }) => void blobs.set(relativePath, data),
      read: async ({ relativePath }) => blobs.get(relativePath) ?? Buffer.alloc(0),
      delete: async ({ relativePath }) => void blobs.delete(relativePath),
    },
    logger,
    now: () => NOW,
    readSource: async () => jpeg(),
  })
  let next = 0
  const annotations = new RetrainAnnotationStore({
    annotationLedger: ledgers.retrainAnnotations,
    frameLedger: ledgers.retrainFrames,
    logger,
    now: () => NOW,
    newId: () => `a${(next += 1)}`,
  })
  const retrain = new RetrainService({
    tracks: {
      listStaging: async () => [],
      listDeviceIds: async () => [],
      getPersistedByTrackId: async () => null,
      readStatus: async () => null,
      setStatus: async () => undefined,
    },
    media: { listTrackMedia: async () => [], readBlob: async () => null },
    frames,
    annotations,
    runner: async () => {
      throw new Error('no runner')
    },
    logger,
    // A neighbour alive at the same instant, in FRAME coordinates.
    pipelineEvidence: {
      tracksAround: async () => [
        {
          ...record('neighbour'),
          frameWidth: 640,
          frameHeight: 480,
          positions: [{ x: 10, y: 10, timestamp: NOW, bbox: { x: 0, y: 0, w: 20, h: 40 } }],
        },
      ],
      subjectBoxes: async () => [],
    },
  })
  picture = new DiscardPicture({
    frames: {
      listByTrack: (trackId) => frames.listByTrack(trackId),
      copyFrame: (input) => frames.copyFrame(input),
      claimByHand: (frameId) => frames.claimByHand(frameId),
      mergeVerdictSubject: async (frameId, subject) => {
        if (failing.box) throw new Error('row write failed')
        return frames.mergeVerdictSubject(frameId, subject)
      },
    },
    annotations,
    memberships: {
      collectionsOf: async (ids) =>
        new Map(ids.filter((id) => collected.has(id)).map((id) => [id, ['c1']])),
    },
    retrain: {
      removeFrame: async (frame) => {
        if (failing.remove) throw new Error('delete failed')
        return retrain.removeFrame(frame)
      },
    },
    media: { listInfoByOwner },
    logger,
    now: () => NOW,
  })
  const facade = new DiscardedTrackFacade({
    store: () => store,
    mediaStore: () => ({ listInfoByOwner }),
    eventMediaPathPrefix: () => '',
    zoneCatalogue: () => null,
    now: () => NOW,
    picture: () => picture,
    gateSettings: async (deviceId) => {
      if (unreadable.has(deviceId)) throw new Error('store unreachable')
      return gates.get(deviceId) ?? { enabled: true, minConfidence: 0.4 }
    },
    logger,
  })
  const label = (trackId: string, value: 'was-real' | 'correct-discard' | null) =>
    facade.labelDiscardedTrack({ deviceId: CAMERA, trackId, label: value })
  const copyOf = async (trackId: string) => {
    const [copy] = await frames.listByTrack(trackId)
    if (copy === undefined) throw new Error(`no copy of ${trackId}`)
    return copy
  }
  return {
    store,
    facade,
    frames,
    retrain,
    label,
    noPicture,
    unreadable,
    gates,
    collected,
    failing,
    copyOf,
    logger,
  }
}

describe('it was real', () => {
  it('copies the picture and its box into the retraining set, once', async () => {
    const h = await harness()
    await h.store.put(record('t1', { collapsedCount: 2 }))
    expect((await h.label('t1', 'was-real'))?.retrainPicture).toBe('added')
    expect((await h.label('t1', 'was-real'))?.retrainPicture).toBe('already-there')
    const copies = await h.frames.listByTrack('t1')
    expect(copies).toHaveLength(1)
    expect(copies[0]).toMatchObject({
      deviceId: CAMERA,
      cropPicture: true,
      heldByLabel: true,
      verdictSubjects: [
        { trackId: 't1', className: 'person', bbox: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      ],
    })
    // The picture is a crop: only the frozen box is drawn on it, no camera-frame neighbour.
    const [wire] = await h.retrain.toWireFrames(copies)
    expect(wire?.pipelineBoxes?.map((b) => b.trackId)).toEqual(['t1'])
    // Two repeats folded into one record are one row of the report.
    const [row] = await h.facade.getDiscardReport({})
    expect(row).toMatchObject({ discarded: 1, labelled: 1, wasReal: 1 })
  })

  it('takes it out again when the label changes', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    await h.label('t1', 'was-real')
    expect((await h.label('t1', 'correct-discard'))?.retrainPicture).toBe('removed')
    expect(await h.frames.listByTrack('t1')).toEqual([])
    expect((await h.label('t1', null))?.retrainPicture).toBe('none')
  })

  it('leaves a frame somebody selected by hand', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    await h.label('t1', 'was-real')
    const [copy] = await h.frames.listByTrack('t1')
    await h.retrain.selectFrames({
      deviceId: CAMERA,
      trackId: 't1',
      mediaIds: [copy?.sourceMediaId ?? 0],
    })
    expect((await h.label('t1', null))?.retrainPicture).toBe('kept-by-hand')
    expect(await h.frames.listByTrack('t1')).toHaveLength(1)
  })

  it.each([
    [
      'boxed',
      async (h: Awaited<ReturnType<typeof harness>>, frameId: string) => {
        await h.retrain.saveAnnotations({
          deviceId: CAMERA,
          frameId,
          annotations: [
            {
              bbox: { x: 0.2, y: 0.2, w: 0.4, h: 0.4 },
              macroClass: 'person',
              kind: 'subject',
              source: 'operator',
            },
          ],
        })
      },
    ],
    [
      'marked complete',
      async (h: Awaited<ReturnType<typeof harness>>, frameId: string) => {
        await h.frames.setComplete(frameId, true)
      },
    ],
    [
      'put in a collection',
      async (h: Awaited<ReturnType<typeof harness>>, frameId: string) => {
        h.collected.add(frameId)
      },
    ],
  ])('leaves a frame %s by hand', async (_name, work) => {
    const h = await harness()
    await h.store.put(record('t1'))
    await h.label('t1', 'was-real')
    await work(h, (await h.copyOf('t1')).frameId)
    expect((await h.label('t1', null))?.retrainPicture).toBe('kept-by-hand')
    expect(await h.frames.listByTrack('t1')).toHaveLength(1)
  })

  it('completes on a retry a copy whose box did not land', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    h.failing.box = true
    expect((await h.label('t1', 'was-real'))?.retrainPicture).toBe('unavailable')
    h.failing.box = false
    expect((await h.label('t1', 'was-real'))?.retrainPicture).toBe('already-there')
    expect((await h.copyOf('t1')).verdictSubjects).toHaveLength(1)
  })

  it('saves the label and says so when the clean-up fails, without rejecting', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    await h.label('t1', 'was-real')
    const warn = vi.spyOn(h.logger, 'warn')
    h.failing.remove = true
    expect((await h.label('t1', null))?.retrainPicture).toBe('none')
    expect((await h.store.get(CAMERA, 't1'))?.discard.label).toBeUndefined()
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: CAMERA } }),
    )
  })

  it('saves the label when the picture is gone, and says so', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    h.noPicture.add('t1')
    const answer = await h.label('t1', 'was-real')
    expect(answer?.retrainPicture).toBe('unavailable')
    expect((await h.store.get(CAMERA, 't1'))?.discard.label).toBe('was-real')
  })

  it('applies two quick answers in the order they were given', async () => {
    const h = await harness()
    await h.store.put(record('t1'))
    const [first, second] = await Promise.all([
      h.label('t1', 'was-real'),
      h.label('t1', 'correct-discard'),
    ])
    expect(first?.retrainPicture).toBe('added')
    expect(second?.retrainPicture).toBe('removed')
    expect((await h.store.get(CAMERA, 't1'))?.discard.label).toBe('correct-discard')
    expect(await h.frames.listByTrack('t1')).toEqual([])
  })
})

describe('labelling deletes nothing', () => {
  it('keeps an old record cleared while the unlabelled are at their cap', async () => {
    const h = await harness()
    await h.store.put(record('old', { label: 'correct-discard' }, CAMERA, NOW - DAY))
    for (let i = 0; i < DISCARD_MAX_PER_DEVICE; i += 1) {
      await h.store.put(record(`p${i}`, {}, CAMERA, NOW + i))
    }
    expect(await h.label('old', null)).not.toBeNull()
    expect(await h.store.get(CAMERA, 'old')).not.toBeNull()
  })

  it('keeps an old record labelled while 200 newer ones are labelled', async () => {
    const h = await harness()
    await h.store.put(record('old', {}, CAMERA, NOW - DAY))
    for (let i = 0; i < DISCARD_LABELLED_MAX_PER_DEVICE; i += 1) {
      await h.store.put(record(`l${i}`, { label: 'correct-discard' }, CAMERA, NOW + i))
    }
    expect((await h.label('old', 'was-real'))?.retrainPicture).toBe('added')
    expect(await h.store.get(CAMERA, 'old')).not.toBeNull()
  })

  it('leaves the retraining copy in the set for good when the cap removes its record', async () => {
    const h = await harness()
    await h.store.put(record('old', {}, CAMERA, NOW - DAY))
    await h.label('old', 'was-real')
    for (let i = 0; i < DISCARD_LABELLED_MAX_PER_DEVICE; i += 1) {
      await h.store.put(record(`l${i}`, { label: 'correct-discard' }, CAMERA, NOW + i))
    }
    const removed = await h.store.sweep({
      deviceId: CAMERA,
      trackCutoffMs: null,
      discardedCutoffMs: null,
      labelledCutoffMs: 0,
    })
    expect(removed).toEqual(['old'])
    expect((await h.copyOf('old')).heldByLabel).toBeUndefined()
  })
})

describe('the report', () => {
  it('has a row per camera, and cannot measure one whose settings read fails', async () => {
    const h = await harness()
    await h.store.put(record('a'))
    await h.store.put(record('b', {}, 202))
    h.unreadable.add(202)
    const rows = await h.facade.getDiscardReport({})
    expect(rows).toMatchObject([
      { deviceId: CAMERA, discarded: 1, bar: 0.4, gateEnabled: true },
      { deviceId: 202, bar: null, gateEnabled: null, proposal: { kind: 'cannot-measure' } },
    ])
  })

  it('says the gate is off', async () => {
    const h = await harness()
    await h.store.put(record('a'))
    h.gates.set(CAMERA, { enabled: false, minConfidence: 0.4 })
    const [row] = await h.facade.getDiscardReport({ deviceId: CAMERA })
    expect(row).toMatchObject({
      gateEnabled: false,
      proposal: { kind: 'keep', reason: 'gate-off' },
    })
  })

  it('forgets a removed camera', async () => {
    const h = await harness()
    await h.store.put(record('a'))
    await h.label('a', 'was-real')
    await h.store.removeDevice(CAMERA)
    expect(await h.facade.getDiscardReport({})).toEqual([])
    expect(await h.facade.listDiscardLabelQueue({ limit: 20 })).toEqual([])
  })
})

describe('labelled records outlive the discarded window', () => {
  const sweep = (store: DiscardedTrackStore) =>
    store.sweep({
      deviceId: CAMERA,
      trackCutoffMs: NOW - 7 * DAY,
      discardedCutoffMs: NOW - 7 * DAY,
      labelledCutoffMs: NOW - DISCARD_LABELLED_KEEP_MS,
    })

  it('keeps either label 90 days', async () => {
    const h = await harness()
    await h.store.put(record('real', { label: 'was-real' }, CAMERA, NOW - 30 * DAY))
    await h.store.put(record('wrong', { label: 'correct-discard' }, CAMERA, NOW - 30 * DAY))
    await h.store.put(record('plain', {}, CAMERA, NOW - 30 * DAY))
    await h.store.put(record('ancient', { label: 'correct-discard' }, CAMERA, NOW - 91 * DAY))
    expect([...(await sweep(h.store))].toSorted()).toEqual(['ancient', 'plain'])
  })

  it('counts them past 300 rows, under a cap of their own', async () => {
    const h = await harness()
    for (let i = 0; i < 20; i += 1) {
      await h.store.put(record(`l${i}`, { label: 'was-real' }, CAMERA, NOW - DAY + i))
    }
    for (let i = 0; i < DISCARD_MAX_PER_DEVICE + 5; i += 1) {
      await h.store.put(record(`p${i}`, {}, CAMERA, NOW + i))
    }
    expect(await h.store.trim(CAMERA)).toHaveLength(5)
    const [row] = await h.facade.getDiscardReport({ deviceId: CAMERA })
    expect(row).toMatchObject({
      discarded: DISCARD_MAX_PER_DEVICE + 20,
      labelled: 20,
      proposal: { kind: 'lower', bar: 0.35, realRecovered: 20 },
    })
  })

  it('holds the labelled ones to their cap, oldest out', async () => {
    const h = await harness()
    for (let i = 0; i < DISCARD_LABELLED_MAX_PER_DEVICE + 2; i += 1) {
      await h.store.put(record(`l${i}`, { label: 'correct-discard' }, CAMERA, NOW + i))
    }
    expect([...(await h.store.trim(CAMERA))].toSorted()).toEqual(['l0', 'l1'])
  })
})

describe('the labelling queue', () => {
  it('gives the nearest under the bar first, then the rest, only with a picture', async () => {
    const h = await harness()
    await h.store.put(record('far', { bestScore: 0.27 }))
    await h.store.put(record('near', { bestScore: 0.39 }))
    await h.store.put(record('blind', { bestScore: 0.395 }))
    await h.store.put(record('other', { reason: 'no-detection', bestScore: undefined }))
    await h.store.put(record('done', { label: 'was-real', bestScore: 0.38 }))
    await h.store.put(record('second', { bestScore: 0.38 }, 202))
    h.noPicture.add('blind')
    const all = await h.facade.listDiscardLabelQueue({ limit: 20 })
    expect(all.map((t) => t.trackId)).toEqual(['near', 'second', 'far', 'other'])
    const one = await h.facade.listDiscardLabelQueue({ deviceId: CAMERA, limit: 1 })
    expect(one.map((t) => t.trackId)).toEqual(['near'])
  })
})
