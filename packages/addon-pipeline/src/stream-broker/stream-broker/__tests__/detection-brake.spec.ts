/** A conversion that starts now gives way when detection is slow, and nobody waits for ever (D1293). */
import { type CameraLoad, DETECTION_BLIND_MS, DETECTION_IN_A_ROW } from '@dominevo/types/node'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { linesOf } from '../../media-session/__tests__/fixtures/session-rig.js'
import {
  BRAKE_BLIND_MS,
  BRAKE_LONGEST_MS,
  BRAKE_NOT_SLOW_MS,
  BRAKE_READ_EVERY_MS,
  DetectionBrake,
} from '../detection-brake.js'

const ON = 'live conversions start reduced: detection is slower than normal'
const OFF = 'live conversions start in full again'
/** Enough readings to know what is normal. */
const QUIET = 6
/** Three times ten seconds, that begin where the slow ones end or a little later. */
const CALM = 20
const NO_NORMAL =
  'live conversions have no brake yet: one has run since before the normal was known'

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

  /** Two seconds of detection at this speed, then a reading; as many times as asked. */
  const readings = async (count: number, ms: number, lost = 0): Promise<void> => {
    for (let i = 0; i < count; i += 1) {
      clock += BRAKE_READ_EVERY_MS
      cameras = cameras.map((camera) => ({
        ...camera,
        answered: camera.answered + 40 - lost,
        answeredMs: camera.answeredMs + (40 - lost) * ms,
        shed: camera.shed + lost,
      }))
      await brake.look()
    }
  }

  /** Slower, and one frame in eight gets no detection. */
  const slow = (count: number): Promise<void> => readings(count, 90, 5)

  it('goes on after three slow readings in a row, not after two and a good one', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(2)
    await readings(1, 50)
    await slow(2)
    expect(brake.on).toBe(false)
    await slow(1)
    expect(brake.on).toBe(true)
    expect(linesOf(logger, ON)).toHaveLength(1)
  })

  it('goes on for frames that get no detection, however fast the others are', async () => {
    await readings(QUIET, 50)
    running = 1
    await readings(3, 50, 15)
    expect(brake.on).toBe(true)
  })

  it('slower, but every frame gets its detection: nothing is held back for that', async () => {
    await readings(QUIET, 50)
    running = 1
    await readings(60, 150)
    expect(brake.on).toBe(false)
  })

  it('a camera that always loses frames may lose a few more: chance does that', async () => {
    await readings(QUIET, 50, 4)
    running = 1
    await readings(30, 72, 7)
    expect(brake.on).toBe(false)
    await readings(3, 72, 14)
    expect(brake.on).toBe(true)
  })

  it('one lost frame in a reading is nothing, two are', async () => {
    const few = async (lost: number): Promise<void> => {
      clock += BRAKE_READ_EVERY_MS
      cameras = cameras.map((camera) => ({
        ...camera,
        answered: camera.answered + 10 - lost,
        answeredMs: camera.answeredMs + (10 - lost) * 72,
        superseded: camera.superseded + lost,
      }))
      await brake.look()
    }
    await readings(QUIET, 50)
    running = 1
    for (let i = 0; i < 5; i += 1) for (const lost of [1, 1, 2]) await few(lost)
    expect(brake.on).toBe(false)
    for (const lost of [2, 2, 2]) await few(lost)
    expect(brake.on).toBe(true)
  })

  it('1.3 times the normal is borne, also with one frame in ten lost', async () => {
    await readings(QUIET, 50)
    running = 1
    await readings(30, 65, 4)
    expect(brake.on).toBe(false)
  })

  it('1.3 times the normal, the worst that was measured, does nothing', async () => {
    await readings(QUIET, 50)
    running = 2
    await readings(10, 65)
    expect(brake.on).toBe(false)
  })

  it('goes off after half a minute of calm, and lets those who wait know', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(3)
    const told = vi.fn()
    void brake.untilOff(new AbortController().signal).then(told)
    await readings(12, 55)
    // Ten seconds that are not calm begin the half minute again.
    await readings(5, 70)
    await readings(12, 55)
    expect(brake.on).toBe(true)
    expect(told).not.toHaveBeenCalled()
    await readings(CALM - 12, 55)
    expect(brake.on).toBe(false)
    expect(told).toHaveBeenCalledWith(true)
    expect(linesOf(logger, OFF)).toHaveLength(1)
    // It is still the node's normal: slow again is on again.
    await slow(3)
    expect(brake.on).toBe(true)
  })

  it('goes off when detection is not slow for two minutes, though a conversion runs all the time', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(3)
    // 1.3 times the normal: neither slow nor calm, and nothing is learned while one runs.
    await readings(BRAKE_NOT_SLOW_MS / BRAKE_READ_EVERY_MS - 1, 65)
    expect(brake.on).toBe(true)
    await readings(1, 65)
    expect(brake.on).toBe(false)
    expect(linesOf(logger, OFF)).toHaveLength(1)
  })

  it('what turns it on begins those two minutes again, a single slow reading does not', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(3)
    await readings(BRAKE_NOT_SLOW_MS / BRAKE_READ_EVERY_MS - 4, 65)
    await slow(3)
    await readings(BRAKE_NOT_SLOW_MS / BRAKE_READ_EVERY_MS - 2, 65)
    await slow(1)
    expect(brake.on).toBe(true)
    await readings(1, 65)
    expect(brake.on).toBe(false)
  })

  it('an engine that answers nothing at all is slow, with no normal to compare with', async () => {
    running = 1
    await readings(1, 50)
    for (let i = 0; i < DETECTION_IN_A_ROW; i += 1) {
      expect(brake.on).toBe(false)
      // No answer has no time: it is judged once it lasts for a while.
      clock += 4 * BRAKE_READ_EVERY_MS
      cameras = cameras.map((camera) => ({ ...camera, unanswered: camera.unanswered + 10 }))
      await brake.look()
    }
    expect(brake.on).toBe(true)
  })

  it('an engine that never answers does not hold for ever either', async () => {
    running = 1
    let held = 0
    const minutes = 60
    for (let i = 0; i < minutes * 6; i += 1) {
      clock += 10_000
      cameras = cameras.map((camera) => ({ ...camera, unanswered: camera.unanswered + 10 }))
      await brake.look()
      if (brake.on) held += 1
    }
    expect(held).toBeGreaterThan(0)
    expect(held / 6).toBeLessThanOrEqual((BRAKE_LONGEST_MS / 60_000) * 3)
  })

  it('readings far apart are not in a row', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(2)
    clock += BRAKE_BLIND_MS
    await slow(1)
    expect(brake.on).toBe(false)
    await slow(2)
    expect(brake.on).toBe(true)
  })

  it('says once that it cannot judge, when a conversion ran from the start', async () => {
    running = 1
    // The first of them is compared with nothing.
    await readings(1 + DETECTION_BLIND_MS / BRAKE_READ_EVERY_MS, 500)
    expect(linesOf(logger, NO_NORMAL)).toHaveLength(0)
    await readings(20, 500)
    expect(linesOf(logger, NO_NORMAL)).toHaveLength(1)
    expect(brake.on).toBe(false)
  })

  it('a stretch that began while a conversion ran teaches nothing, however late it ends', async () => {
    running = 1
    await readings(2, 50)
    running = 0
    away = true
    await readings(35, 50)
    away = false
    await readings(1, 50)
    running = 1
    await slow(8)
    expect(brake.on).toBe(false)
  })

  it('a stopped one is not started again', async () => {
    const read = vi.fn(async () => cameras)
    const stopped = new DetectionBrake({ read, running: () => 0, logger, now: () => clock })
    stopped.stop()
    stopped.start()
    expect(read).not.toHaveBeenCalled()
  })

  it('a reading that comes back after the end turns nothing on', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(2)
    const last = slow(1)
    brake.stop()
    await last
    expect(brake.on).toBe(false)
    expect(linesOf(logger, ON)).toHaveLength(0)
  })

  it('a wait that is given up, and one that the end of the addon finds, end', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(3)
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

  it('does not stay on when nobody can say how detection does', async () => {
    await readings(QUIET, 50)
    running = 1
    await slow(3)
    away = true
    await slow(BRAKE_BLIND_MS / BRAKE_READ_EVERY_MS - 1)
    expect(brake.on).toBe(true)
    await slow(1)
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
