/**
 * D1263 wired through the booted addon: every processed frame hands the alarm zone gate the
 * boxes it observed. Without this line a subject that leaves an excluded zone while its box
 * still touches it produces no event, and the alarm stays silent with every gate spec green.
 *
 * Disarm: drop the `observeTrackBoxes` call in `processFrame` and this fails.
 */
import type { FrameResult, PipelineInferenceResultPayload } from '@dominevo/types'
import { createEvent, EventCategory } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NotificationCenter } from '../../notification-center/index.js'
import { type Booted, bootAnalytics } from './boot-analytics.js'

const DEVICE_ID = 101
const booted: Booted[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(booted.splice(0).map((b) => b.addon.shutdown()))
})

function emitFrame(b: Booted, timestamp: number, x: number): void {
  const frame: FrameResult = {
    kind: 'frame',
    frameId: `f-${String(timestamp)}`,
    deviceId: DEVICE_ID,
    timestamp,
    width: 640,
    height: 480,
    detections: [
      {
        id: 'a',
        kind: 'first-level',
        macroClass: 'person',
        score: 0.9,
        labels: [],
        bbox: { x, y: 100, width: 60, height: 150 },
      },
    ],
  }
  const payload: PipelineInferenceResultPayload = { deviceId: DEVICE_ID, frame, nodeId: 'hub' }
  b.bus.bus.emit(
    createEvent(
      EventCategory.PipelineInferenceResult,
      { type: 'addon', id: 'pipeline-runner' },
      payload,
    ),
  )
}

describe('the alarm zone gate sees every frame (D1263)', () => {
  it('receives the observed boxes in frame pixels, with the frame size', async () => {
    const b = await bootAnalytics(DEVICE_ID, async () => null)
    booted.push(b)
    const center: unknown = Reflect.get(b.addon, 'notificationCenter')
    if (!(center instanceof NotificationCenter)) throw new Error('no notification center')
    const spy = vi.spyOn(center, 'observeTrackBoxes')
    const start = Date.now()
    for (let i = 0; i < 12; i += 1) {
      emitFrame(b, start + i * 200, 100 + i * 5)
      await new Promise<void>((r) => setTimeout(r, 5))
    }
    await vi.waitFor(() => {
      const seen = spy.mock.calls.map(([frame]) => frame).filter((f) => f.tracks.length > 0)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen[0]).toMatchObject({ deviceId: DEVICE_ID, frameWidth: 640, frameHeight: 480 })
      expect(seen[0]?.tracks[0]?.bbox).toMatchObject({ w: 60, h: 150 })
    })
  }, 20_000)
})
