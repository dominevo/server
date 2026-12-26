/**
 * The training review set holds every camera; a caller reads the frames, boxes and tracks of the
 * cameras they may view (planning#1644).
 *
 * Disarm: any `callerMayView` of `retrain-service.ts` / `retrain-collection-service.ts`, or the
 * `caller` a provider method of `index.ts` hands on.
 */
import type { CapCaller, MediaFileRef, Track } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootPipelineAnalytics } from '../../__tests__/boot-pipeline-analytics.js'
import { makeAnalyticsWorld } from '../../__tests__/fake-records.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import type PipelineAnalyticsAddon from '../../index.js'
import { RetrainAnnotationStore } from '../retrain-annotation-store.js'
import { RetrainCollectionService } from '../retrain-collection-service.js'
import { RetrainCollectionStore } from '../retrain-collection-store.js'
import { RetrainFrameStore } from '../retrain-frame-store.js'
import { RetrainService } from '../retrain-service.js'
import { jpegOf, memoryBlobs } from './retrain-fixtures.js'

const A = 101
const B = 102
const ANN: CapCaller = { userId: 'ann', isAdmin: false, viewableDevices: [A, 900] }
const UNSTAMPED: CapCaller = { userId: 'bob', isAdmin: false }
const EVERYBODY: readonly (CapCaller | undefined)[] = [{ userId: 'root', isAdmin: true }, undefined]
const PAGE = { page: 1, pageSize: 10 }
const MEDIA: readonly MediaFileRef[] = [
  { mediaId: 501, kind: 'keyFrame', sizeBytes: 10, timestamp: 1 },
]

function trackOf(deviceId: number): Track {
  return {
    trackId: `t-${deviceId}`,
    deviceId,
    className: 'person',
    firstSeen: 1,
    lastSeen: 2,
    state: 'new',
    active: false,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
  }
}

async function world() {
  const { ledgers } = await makeAnalyticsWorld()
  const logger = makeSilentLogger()
  let ids = 0
  const newId = (): string => `id-${++ids}`
  const frames = new RetrainFrameStore({
    frameLedger: ledgers.retrainFrames,
    storage: memoryBlobs(),
    logger,
    now: () => 1000 + ++ids,
    readSource: async () => jpegOf(64, 36),
  })
  const annotations = new RetrainAnnotationStore({
    annotationLedger: ledgers.retrainAnnotations,
    frameLedger: ledgers.retrainFrames,
    logger,
    now: () => 1,
    newId,
  })
  const store = new RetrainCollectionStore({
    collectionLedger: ledgers.retrainCollections,
    membershipLedger: ledgers.retrainCollectionFrames,
    logger,
    now: () => 1,
    newId,
  })
  const tracks: readonly Track[] = [A, B].map(trackOf)
  const service = new RetrainService({
    tracks: {
      listStaging: async (deviceId) => tracks.filter((t) => t.deviceId === deviceId),
      listDeviceIds: async () => [A, B],
      getPersistedByTrackId: async (id) => tracks.find((t) => t.trackId === id) ?? null,
      readStatus: async () => null,
      setStatus: async () => undefined,
    },
    media: { listTrackMedia: async () => MEDIA, readBlob: async () => null },
    frames,
    annotations,
    memberships: store,
    runner: async () => {
      throw new Error('not used')
    },
    logger,
  })
  const collections = new RetrainCollectionService({
    collections: store,
    frames,
    annotations,
    retrain: service,
    captureStill: async () => ({ outcome: 'ok', jpeg: jpegOf(64, 36), gopStartMs: 0 }),
    logger,
  })
  const created = await store.create({ name: 'both' })
  if (created.kind !== 'created') throw new Error('collection refused')
  const frameIds: Record<number, string> = {}
  for (const deviceId of [A, B]) {
    const copy = await frames.copyFrame({
      deviceId,
      trackId: `t-${deviceId}`,
      sourceMediaId: 501,
      sourceKind: 'keyFrame',
    })
    if (copy.kind !== 'copied') throw new Error('copy refused')
    const { frameId } = copy.frame
    frameIds[deviceId] = frameId
    await store.addFrame({ collectionId: created.collection.id, frameId, deviceId })
    await service.saveAnnotations({
      deviceId,
      frameId,
      annotations: [
        {
          bbox: { x: 0, y: 0, w: 1, h: 1 },
          macroClass: 'person',
          kind: 'subject',
          source: 'operator',
        },
      ],
    })
  }
  const idOf = (deviceId: number): string => frameIds[deviceId] ?? 'none'
  return { service, collections, collectionId: created.collection.id, idOf }
}

const cameras = (rows: readonly { readonly deviceId: number }[]): readonly number[] =>
  rows.map((r) => r.deviceId).toSorted()

describe('the retrain reads, per caller', () => {
  let w: Awaited<ReturnType<typeof world>>
  beforeEach(async () => {
    w = await world()
  })

  /** The cameras each list answers with. */
  async function lists(caller: CapCaller | undefined) {
    return {
      staging: cameras(await w.service.listStaging({ caller })),
      page: cameras((await w.service.listCorpusPage(PAGE, caller)).frames),
      boxes: cameras(await w.service.listAnnotations({ frameIds: [w.idOf(A), w.idOf(B)], caller })),
      collection: cameras(await w.collections.listFrames({ collectionId: w.collectionId, caller })),
    }
  }
  const all = (ids: readonly number[]) => ({ staging: ids, page: ids, boxes: ids, collection: ids })

  it('lists the cameras a caller may view, none without a stamp, all for an administrator and the system', async () => {
    expect(await lists(ANN)).toEqual(all([A]))
    expect(await lists(UNSTAMPED)).toEqual(all([]))
    for (const caller of EVERYBODY) expect(await lists(caller)).toEqual(all([A, B]))
  })

  it('counts and pages only those cameras, also when the filter names others', async () => {
    const paged = await w.service.listCorpusPage({ page: 1, pageSize: 1 }, ANN)
    expect([paged.total, cameras(paged.frames)]).toEqual([1, [A]])
    const named = { ...PAGE, deviceIds: [A, B] }
    expect((await w.service.listCorpusPage(named, ANN)).total).toBe(1)
    expect((await w.service.listCorpusPage({ ...PAGE, deviceIds: [B] }, ANN)).total).toBe(0)
    expect((await w.service.listCorpusPage(named)).total).toBe(2)
    expect(cameras(await w.service.listStaging({ deviceIds: [A, B], caller: ANN }))).toEqual([A])
  })

  it('answers a track of another camera as one that has nothing', async () => {
    const own = await w.service.listFrames(`t-${A}`, ANN)
    expect([own.candidates.length, own.copies.length]).toEqual([1, 1])
    expect(await w.service.listFrames(`t-${B}`, ANN)).toEqual({ candidates: [], copies: [] })
    expect(await w.service.listAnnotations({ trackId: `t-${B}`, caller: ANN })).toEqual([])
    for (const caller of EVERYBODY) {
      const list = await w.service.listFrames(`t-${B}`, caller)
      expect([list.candidates.length, list.copies.length]).toEqual([1, 1])
    }
  })

  it('answers the image of another camera as one that does not exist', async () => {
    const refusal = (id: string) => `retrain frame ${id} does not exist`
    await expect(w.service.getFrameImage(w.idOf(B), ANN)).rejects.toThrow(refusal(w.idOf(B)))
    await expect(w.service.getFrameImage('gone', ANN)).rejects.toThrow(refusal('gone'))
    expect((await w.service.getFrameImage(w.idOf(A), ANN)).width).toBe(64)
    for (const caller of EVERYBODY) {
      expect((await w.service.getFrameImage(w.idOf(B), caller)).width).toBe(64)
    }
  })
})

describe('the provider hands the caller on', () => {
  let addon: PipelineAnalyticsAddon | undefined
  afterEach(async () => {
    vi.restoreAllMocks()
    if (addon) await addon.shutdown()
    addon = undefined
  })

  it('in every retrain read', async () => {
    const service = RetrainService.prototype
    const staging = vi.spyOn(service, 'listStaging').mockResolvedValue([])
    const page = vi
      .spyOn(service, 'listCorpusPage')
      .mockResolvedValue({ frames: [], total: 0, ...PAGE })
    const frames = vi.spyOn(service, 'listFrames').mockResolvedValue({ candidates: [], copies: [] })
    const image = vi
      .spyOn(service, 'getFrameImage')
      .mockResolvedValue({ base64: '', width: 1, height: 1 })
    const boxes = vi.spyOn(service, 'listAnnotations').mockResolvedValue([])
    const members = vi.spyOn(RetrainCollectionService.prototype, 'listFrames').mockResolvedValue([])
    const booted = await bootPipelineAnalytics()
    addon = booted
    await booted.listRetrainStaging({ caller: ANN })
    await booted.listRetrainCorpusPage({ ...PAGE, caller: ANN })
    await booted.listRetrainFrames({ trackId: 't', caller: ANN })
    await booted.getRetrainFrameImage({ frameId: 'f', caller: ANN })
    await booted.listRetrainAnnotations({ trackId: 't', caller: ANN })
    await booted.listRetrainCollectionFrames({ collectionId: 'c', caller: ANN })
    expect(staging).toHaveBeenCalledWith({ caller: ANN })
    expect(page).toHaveBeenCalledWith(PAGE, ANN)
    expect(frames).toHaveBeenCalledWith('t', ANN)
    expect(image).toHaveBeenCalledWith('f', ANN)
    expect(boxes).toHaveBeenCalledWith({ trackId: 't', caller: ANN })
    expect(members).toHaveBeenCalledWith({ collectionId: 'c', caller: ANN })
  })
})
