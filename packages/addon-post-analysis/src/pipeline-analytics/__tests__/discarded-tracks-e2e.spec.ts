/**
 * Discarded tracks (planning#1377) — end to end through the booted addon: a
 * retracted birth is kept when it was a near miss, with the pixels the gate
 * judged, and is left out when it was not. A held suppression stores nothing.
 */
import type {
  FrameHandle,
  FrameResult,
  IEventBus,
  ObjectDetection,
  PipelineInferenceResultPayload,
} from '@dominevo/types'
import { createEvent, EventCategory } from '@dominevo/types'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CONFIRMATION_CROP_MAX_WIDTH } from '../index.js'
import { type Booted, bootAnalytics } from './boot-analytics.js'
import {
  FAKE_SESSION_ROOT,
  type FakeNativeCropRequest,
  type FakeRedetectResult,
  makeFakePipelineExecutor,
} from './test-helpers.js'

const DEVICE_ID = 101
const HANDLE: FrameHandle = {
  shmId: 'ring-101',
  slot: 0,
  seq: 2,
  width: 640,
  height: 480,
  format: 'rgb',
  pts: 1,
  byteLength: 640 * 480 * 3,
  nodeId: 'hub',
  slotCount: 8,
}

const PHANTOM: ObjectDetection = {
  id: 'a0',
  kind: 'first-level',
  macroClass: 'animal',
  score: 0.9,
  labels: [],
  bbox: { x: 300, y: 300, width: 90, height: 70 },
}

/** The gate's bar is 0.4 by default: 0.3 is within 0.15 of it, 0.05 is not. */
function redetect(score: number): FakeRedetectResult {
  return {
    width: 320,
    height: 320,
    detections: [{ macroClass: 'animal', score, bbox: { x: 120, y: 160, width: 80, height: 62 } }],
  }
}

let cropJpegBase64 = ''

beforeAll(async () => {
  const jpeg = await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 90, g: 60, b: 30 } },
  })
    .jpeg()
    .toBuffer()
  cropJpegBase64 = jpeg.toString('base64')
})

function buildFrame(timestamp: number, detections: readonly ObjectDetection[]): FrameResult {
  return {
    kind: 'frame',
    ...FAKE_SESSION_ROOT,
    frameId: `f-${timestamp}`,
    deviceId: DEVICE_ID,
    timestamp,
    width: 640,
    height: 480,
    detections,
  }
}

function emitInference(
  bus: IEventBus,
  frame: FrameResult,
  source?: PipelineInferenceResultPayload['source'],
): void {
  const payload: PipelineInferenceResultPayload = {
    deviceId: DEVICE_ID,
    frame,
    nodeId: 'hub',
    frameHandle: HANDLE,
    ...(source !== undefined ? { source } : {}),
  }
  bus.emit(
    createEvent(
      EventCategory.PipelineInferenceResult,
      { type: 'addon', id: 'pipeline-runner' },
      payload,
    ),
  )
}

async function flush(stepMs: number): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, stepMs))
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

function isConfirmationCropRequest(request: FakeNativeCropRequest): boolean {
  return request.maxWidth === CONFIRMATION_CROP_MAX_WIDTH
}

/** The crop a detection carries from the runner: confirm-only, and the picture that is kept. */
function carried(detection: ObjectDetection): ObjectDetection {
  const { x, y, width, height } = detection.bbox
  return {
    ...detection,
    birthEvidence: {
      jpegBase64: cropJpegBase64,
      rect: { x, y, width, height },
      tier: 'analysis',
    },
  }
}

async function runPhantom(
  score: number,
  source?: PipelineInferenceResultPayload['source'],
  detection: ObjectDetection = PHANTOM,
  deviceStoreFails?: () => boolean,
): Promise<Booted> {
  const { executor } = makeFakePipelineExecutor(() => redetect(score))
  const booted = await bootAnalytics(
    DEVICE_ID,
    async (request) => {
      if (!isConfirmationCropRequest(request)) return null
      return { jpeg: cropJpegBase64, width: 320, height: 320, tier: 'native' as const }
    },
    {
      pipelineExecutor: executor,
      ...(deviceStoreFails !== undefined ? { deviceStoreFails } : {}),
    },
  )
  for (let i = 0; i < 8; i += 1) {
    emitInference(
      booted.bus.bus,
      buildFrame(1_000 + i * 100, [{ ...detection, id: `a${i}` }]),
      source,
    )
    await flush(5)
  }
  await flush(10)
  return booted
}

describe('discarded tracks, end to end', () => {
  let booted: Booted | undefined

  afterEach(async () => {
    await flush(1)
    if (booted) await booted.addon.shutdown()
    booted = undefined
  })

  it('stores a suppressed near miss with its keyFrame and keyFrameSmall, as the very Track fields', async () => {
    booted = await runPhantom(0.3)
    expect(booted.logs.map((l) => l.message)).toContain('birth suppressed — track record retracted')
    const kept = await booted.addon.listDiscardedTracks({ deviceId: DEVICE_ID })
    expect(kept).toHaveLength(1)
    const [row] = kept
    expect(row).toMatchObject({
      deviceId: DEVICE_ID,
      className: 'animal',
      active: false,
      discard: { reason: 'scored-below-threshold', notified: false, collapsedCount: 1 },
    })
    // The record is a Track: the same fields a track read answers.
    expect(row?.positions.length).toBeGreaterThan(0)
    expect(typeof row?.firstSeen).toBe('number')
    const media = await booted.addon.listDiscardedTrackMedia({
      trackId: row?.trackId ?? '',
      deviceId: DEVICE_ID,
    })
    expect(media.map((m) => m.kind).toSorted()).toEqual(['keyFrame', 'keyFrameSmall'])
    const fetched = await booted.addon.getDiscardedTrack({
      deviceId: DEVICE_ID,
      trackId: row?.trackId ?? '',
    })
    expect(fetched?.trackId).toBe(row?.trackId)
    // A retracted birth never reaches the historical feed.
    expect(await booted.addon.listTracks({ deviceId: DEVICE_ID })).toEqual([])
  }, 30_000)

  // The box is 300,300 90x70 in 640x480. The judged crop is the context window (360 px square
  // at 165,120); the carried one is the box + 15%.
  it('puts the box inside the judged window when the picture is the judged crop', async () => {
    booted = await runPhantom(0.3)
    const [row] = await booted.addon.listDiscardedTracks({ deviceId: DEVICE_ID })
    expect(row?.discard.pictureBox).toEqual({ x: 0.375, y: 0.5, w: 0.25, h: 0.1944 })
  }, 30_000)

  it('puts the box inside the carried window when the picture is the carried crop', async () => {
    booted = await runPhantom(0.3, undefined, carried(PHANTOM))
    const [row] = await booted.addon.listDiscardedTracks({ deviceId: DEVICE_ID })
    expect(row?.discard.pictureBox).toEqual({ x: 0.1154, y: 0.1154, w: 0.7692, h: 0.7692 })
  }, 30_000)

  it('cannot measure a camera whose settings read fails, whatever the runtime still holds', async () => {
    let failing = false
    booted = await runPhantom(0.3, undefined, PHANTOM, () => failing)
    const [measured] = await booted.addon.getDiscardReport({ deviceId: DEVICE_ID })
    expect(measured).toMatchObject({ bar: 0.4, gateEnabled: true })
    failing = true
    const [row] = await booted.addon.getDiscardReport({ deviceId: DEVICE_ID })
    expect(row).toMatchObject({
      bar: null,
      gateEnabled: null,
      proposal: { kind: 'cannot-measure' },
    })
  }, 30_000)

  it('leaves no record for a suppression far below the bar that nobody was told about', async () => {
    booted = await runPhantom(0.05)
    expect(booted.logs.map((l) => l.message)).toContain('birth suppressed — track record retracted')
    expect(await booted.addon.listDiscardedTracks({ deviceId: DEVICE_ID })).toEqual([])
    const skipped = booted.logs.filter((l) => l.message === 'discarded track not kept')
    expect(skipped.length).toBeGreaterThan(0)
  }, 30_000)

  it('stores nothing when the suppression is only HELD (the camera firmware is the root detector)', async () => {
    booted = await runPhantom(0.3, 'onboard')
    const messages = booted.logs.map((l) => l.message)
    expect(messages).toContain('birth suppression held — the gate is not this root detector')
    expect(messages).not.toContain('birth suppressed — track record retracted')
    expect(await booted.addon.listDiscardedTracks({ deviceId: DEVICE_ID })).toEqual([])
    expect(messages).not.toContain('discarded track kept')
  }, 30_000)
})
