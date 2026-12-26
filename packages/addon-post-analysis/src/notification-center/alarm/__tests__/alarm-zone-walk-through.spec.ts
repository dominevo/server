/**
 * The `alarm` zone stage (D1263) with the REAL tracker in front of the REAL centre: somebody walks
 * through the excluded zone and goes out of view. The `left` event has no box; read as "not
 * known", it set the alarm off for a person who never came in.
 */
import type { FrameResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { FrameProcessor } from '../../../pipeline-analytics/pipeline/frame-processor.js'
import { CAM, LEFT, makeHarness, REFUSED, T0 } from './alarm-zone-harness.js'

const FRAME_MS = 130
const WALKING = 60

function frameAt(index: number, x: number | null): FrameResult {
  return {
    kind: 'frame',
    frameId: `f-${String(index)}`,
    deviceId: CAM,
    timestamp: T0 + index * FRAME_MS,
    width: 1920,
    height: 1080,
    detections:
      x === null
        ? []
        : [
            {
              id: 'd',
              kind: 'first-level',
              macroClass: 'person',
              score: 0.9,
              labels: [],
              bbox: { x, y: 300, width: 100, height: 200 },
            },
          ],
  }
}

/** Walk from x = 60 by `step` pixels a frame, then vanish. Returns the movement states seen. */
async function walk(
  h: Awaited<ReturnType<typeof makeHarness>>,
  step: number,
): Promise<readonly (string | undefined)[]> {
  let now = T0
  const processor = new FrameProcessor(CAM, {}, {}, {}, 'pipeline', { wallClock: () => now })
  processor.setZones([LEFT])
  const states: (string | undefined)[] = []
  let id = 1_000
  for (let i = 0; i < 200; i += 1) {
    now = T0 + i * FRAME_MS
    const frame = frameAt(i, i < WALKING ? 60 + i * step : null)
    const result = processor.process({ timestamp: now, frame })
    for (const event of result.objectEvents) {
      id += 1
      states.push(event.state)
      h.center.onObjectEventPersisted({ ...event, id })
    }
    const spoken = new Set(result.objectEvents.map((e) => e.trackId))
    h.center.observeTrackBoxes({
      deviceId: CAM,
      timestamp: now,
      frameWidth: frame.width,
      frameHeight: frame.height,
      tracks: result.tracked
        .filter((t) => t.matchedThisFrame)
        .map(({ trackId, bbox, className, zones }) => ({
          trackId,
          bbox,
          className,
          zones,
          hasEvent: spoken.has(trackId),
        })),
    })
    if (result.objectEvents.length > 0) await h.settle()
  }
  await h.settle()
  return states
}

describe('alarm zones — a walk through the excluded zone', () => {
  it('ends out of view without setting the alarm off', async () => {
    const h = await makeHarness()
    const states = await walk(h, 8)
    expect(states).toContain('left')
    expect(h.linesOf(REFUSED).length).toBeGreaterThan(1)
    expect(h.panel.currentState()).toBe('armed_night')
    expect(h.rowsOf('Night person')).toBe(0)
  })

  it('that comes out of it sets the alarm off', async () => {
    const h = await makeHarness()
    await walk(h, 20)
    expect(h.linesOf(REFUSED).length).toBeGreaterThan(0)
    expect(h.panel.currentState()).toBe('triggered')
  })
})
