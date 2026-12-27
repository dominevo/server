/** A conversion that starts now gives way when detection is slow, and nobody waits for ever (D1293). */
import { type CameraLoad, DETECTION_BLIND_MS, DETECTION_READ_EVERY_MS } from '@dominevo/types/node'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { linesOf } from '../../media-session/__tests__/fixtures/session-rig.js'
import { DetectionBrake } from '../detection-brake.js'

const ON = 'live conversions start reduced: detection is slower than normal'
const OFF = 'live conversions start in full again'

describe('the brake of live conversions', () => {
  let clock: number
  let running: number
  let cameras: CameraLoad[]
  let away: boolean
  let logger: ReturnType<typeof specLogger>
  let brake: DetectionBrake

  beforeEach(() => {
    clock = 1_700_000_000_000
    running = 0
    away = false
    cameras = [load(1)]
    logger = specLogger()
    brake = new DetectionBrake({
      read: async () => {
        if (away) throw new Error('away')
        return cameras
      },
      running: () => running,
      logger,
      now: () => clock,
    })
  })

  const load = (deviceId: number): CameraLoad => ({
    deviceId,
    active: true,
    answered: 0,
    answeredMs: 0,
    unanswered: 0,
    shed: 0,
    superseded: 0,
  })

  /** Ten seconds of detection at this speed, then a reading; as many times as asked. */
  const readings = async (count: number, ms: number, lost = 0): Promise<void> => {
    for (let i = 0; i < count; i += 1) {
      clock += DETECTION_READ_EVERY_MS
      cameras = cameras.map((camera) => ({
        ...camera,
        answered: camera.answered + 40 - lost,
        answeredMs: camera.answeredMs + (40 - lost) * ms,
        shed: camera.shed + lost,
      }))
      await brake.look()
    }
  }

  it('goes on after three slow readings in a row, not after two and a good one', async () => {
    await readings(3, 50)
    running = 1
    await readings(2, 90)
    await readings(1, 50)
    await readings(2, 90)
    expect(brake.on).toBe(false)
    await readings(1, 90)
    expect(brake.on).toBe(true)
    expect(linesOf(logger, ON)).toHaveLength(1)
  })

  it('goes on for frames that get no detection, however fast the others are', async () => {
    await readings(3, 50)
    running = 1
    await readings(3, 50, 15)
    expect(brake.on).toBe(true)
  })

  it('1.3 times the normal, the worst that was measured, does nothing', async () => {
    await readings(3, 50)
    running = 2
    await readings(10, 65)
    expect(brake.on).toBe(false)
  })

  it('goes off after three calm readings in a row, and lets those who wait know', async () => {
    await readings(3, 50)
    running = 1
    await readings(3, 90)
    const told = vi.fn()
    void brake.untilOff(new AbortController().signal).then(told)
    await readings(2, 55)
    await readings(1, 70)
    await readings(2, 55)
    expect(brake.on).toBe(true)
    expect(told).not.toHaveBeenCalled()
    await readings(1, 55)
    expect(brake.on).toBe(false)
    expect(told).toHaveBeenCalledWith(true)
    expect(linesOf(logger, OFF)).toHaveLength(1)
    // It is still the node's normal: slow again is on again.
    await readings(3, 90)
    expect(brake.on).toBe(true)
  })

  it('a wait that is given up, and one that the end of the addon finds, end', async () => {
    await readings(3, 50)
    running = 1
    await readings(3, 90)
    const abort = new AbortController()
    const left = brake.untilOff(abort.signal)
    const stays = brake.untilOff(new AbortController().signal)
    abort.abort()
    expect(await left).toBe(false)
    expect(await brake.untilOff(abort.signal)).toBe(false)
    brake.stop()
    expect(await stays).toBe(false)
  })

  it('there is no wait while it is off', async () => {
    expect(await brake.untilOff(new AbortController().signal)).toBe(true)
  })

  it('does not stay on when nobody can say for minutes how detection does', async () => {
    await readings(3, 50)
    running = 1
    await readings(3, 90)
    away = true
    await readings(DETECTION_BLIND_MS / DETECTION_READ_EVERY_MS - 1, 90)
    expect(brake.on).toBe(true)
    await readings(1, 90)
    expect(brake.on).toBe(false)
  })

  it('a node without detection has none', async () => {
    cameras = []
    running = 9
    await readings(20, 0)
    away = true
    await readings(20, 0)
    expect(brake.on).toBe(false)
  })
})
