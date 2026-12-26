/**
 * A frame enters the review set under the camera its track names, from a media row that track
 * holds (planning#1644).
 *
 * Disarm: the `foreign` test or the `source === undefined` branch of `selectFrames`; the camera
 * test of `findCopy` or of the existing copy in `copyFrame`.
 */
import type { MediaFileRef } from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnalyticsWorld } from '../../__tests__/fake-records.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { RetrainAnnotationStore } from '../retrain-annotation-store.js'
import { RetrainFrameStore } from '../retrain-frame-store.js'
import { RetrainService } from '../retrain-service.js'
import { jpegOf, memoryBlobs, trackOf } from './retrain-fixtures.js'

const A = 101
const B = 102
const refusedOf = (sourceMediaId: number) => ({
  copied: [],
  refused: [{ sourceMediaId, reason: 'source-missing' }],
})
const row = (mediaId: number): MediaFileRef => ({
  mediaId,
  kind: 'keyFrame',
  sizeBytes: 10,
  timestamp: 7,
})

async function world() {
  const { ledgers } = await makeAnalyticsWorld()
  const logger = makeSilentLogger()
  const readSource = vi.fn(async () => jpegOf(64, 36))
  const frames = new RetrainFrameStore({
    frameLedger: ledgers.retrainFrames,
    storage: memoryBlobs(),
    logger,
    now: () => 1000,
    readSource,
  })
  const tracks = new Map([
    ['t-a', trackOf('t-a', A)],
    ['t-b', trackOf('t-b', B)],
  ])
  const media = new Map([
    ['t-a', [row(501)]],
    ['t-b', [row(502)]],
  ])
  const service = new RetrainService({
    tracks: {
      listStaging: async () => [],
      listDeviceIds: async () => [A, B],
      getPersistedByTrackId: async (id) => tracks.get(id) ?? null,
      readStatus: async () => null,
      setStatus: async () => undefined,
    },
    media: { listTrackMedia: async (id) => media.get(id) ?? [], readBlob: async () => null },
    frames,
    annotations: new RetrainAnnotationStore({
      annotationLedger: ledgers.retrainAnnotations,
      frameLedger: ledgers.retrainFrames,
      logger,
      now: () => 1,
      newId: () => 'id',
    }),
    runner: async () => {
      throw new Error('not used')
    },
    logger,
  })
  return { service, frames, tracks, media, readSource }
}

describe('selecting a frame of a track', () => {
  let w: Awaited<ReturnType<typeof world>>
  beforeEach(async () => {
    w = await world()
  })
  const select = (deviceId: number, trackId: string, ...mediaIds: number[]) =>
    w.service.selectFrames({ deviceId, trackId, mediaIds })

  it('copies a frame the track holds, with its kind and time', async () => {
    const { copied, refused } = await select(A, 't-a', 501)
    expect(refused).toEqual([])
    expect(copied).toHaveLength(1)
    expect(copied[0]).toMatchObject({ deviceId: A, sourceKind: 'keyFrame', capturedAt: 7 })
  })

  it('refuses the track of another camera, copied before or not', async () => {
    expect(await select(A, 't-b', 502)).toEqual(refusedOf(502))
    expect(w.readSource).not.toHaveBeenCalled()
    await select(B, 't-b', 502)
    expect(await select(A, 't-b', 502)).toEqual(refusedOf(502))
  })

  it('refuses a copy that names the camera asked for when the track names another', async () => {
    await w.frames.copyFrame({
      deviceId: A,
      trackId: 't-b',
      sourceMediaId: 502,
      sourceKind: 'keyFrame',
    })
    expect(await select(A, 't-b', 502)).toEqual(refusedOf(502))
    expect(await select(B, 't-b', 502)).toEqual(refusedOf(502))
  })

  it('refuses a media row of another track, and still takes the ones it holds', async () => {
    const { copied, refused } = await select(A, 't-a', 502, 501)
    expect(refused).toEqual(refusedOf(502).refused)
    expect(copied.map((frame) => frame.sourceMediaId)).toEqual([501])
    expect(w.readSource).toHaveBeenCalledTimes(1)
  })

  it.each([
    'media',
    'tracks',
  ] as const)('answers with the earlier copy of the same camera once the %s aged out', async (gone) => {
    await select(A, 't-a', 501)
    w[gone].delete('t-a')
    expect((await select(A, 't-a', 501)).copied).toHaveLength(1)
    expect(await select(B, 't-a', 501)).toEqual(refusedOf(501))
    expect(await select(A, 't-a', 999)).toEqual(refusedOf(999))
    expect(w.readSource).toHaveBeenCalledTimes(1)
  })
})
