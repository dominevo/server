import { beforeEach, describe, expect, it } from 'vitest'
import {
  BLIND_MS,
  type CameraLoad,
  DetectionGuard,
  QUIET_MS,
  READ_EVERY_MS,
} from '../detection-guard.js'
import { type RecordingLogger, recordingLogger } from './fixtures.js'

const camera = (deviceId: number, inferenceMs: number, more: Partial<CameraLoad> = {}) => ({
  ...{ deviceId, active: true, inferenceMs, queueDepth: 0 },
  ...more,
})

describe('conversions give way to detection', () => {
  let clock: number
  let load: readonly CameraLoad[] | Error
  let running: number
  let stopped: Readonly<Record<string, unknown>>[]
  let logger: RecordingLogger
  let guard: DetectionGuard

  beforeEach(() => {
    clock = 1_700_000_000_000
    load = [camera(1, 50)]
    running = 0
    stopped = []
    logger = recordingLogger()
    guard = new DetectionGuard({
      read: async () => {
        if (load instanceof Error) throw load
        return load
      },
      running: () => running,
      stopNewest: (detail) => {
        stopped.push(detail)
        running -= 1
      },
      logger,
      now: () => clock,
      timeoutMs: 20,
    })
  })
  const look = async (times = 1): Promise<void> => {
    for (let i = 0; i < times; i += 1) {
      clock += READ_EVERY_MS
      await guard.look()
    }
  }
  /** The normal of the node is known, and one film is being converted. */
  const converting = async (films = 1): Promise<void> => {
    await look()
    running = films
  }
  const held = async (films = 1): Promise<void> => {
    await converting(films)
    load = [camera(1, 80)]
    await look(3)
    expect(guard.holding).toBe(true)
  }

  it('lets the measured load of two conversions pass', async () => {
    await converting(2)
    load = [camera(1, 73, { queueDepth: 1 })]
    await look(10)
    expect(guard.holding).toBe(false)
  })

  it.each([
    ['inference over one and a half times the normal', camera(1, 76)],
    ['more than five frames waiting', camera(1, 50, { queueDepth: 6 })],
  ])('%s, three times in a row: new conversions wait, and the log says so', async (_what, slow) => {
    await converting()
    load = [slow]
    await look(2)
    load = [camera(1, 50)]
    await look()
    load = [slow]
    await look(2)
    expect(guard.holding).toBe(false)
    await look()
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    expect(logger.lines).toMatchObject([
      { level: 'warn', message: expect.stringContaining('new conversions wait') },
    ])
  })

  it('exactly at the limits is not slow', async () => {
    await converting()
    load = [camera(1, 75, { queueDepth: 5 })]
    await look(5)
    expect(guard.holding).toBe(false)
  })

  it('stops one conversion after three more slow readings, and the next after three more', async () => {
    await held(2)
    await look(2)
    expect(stopped).toEqual([])
    await look()
    expect(stopped).toEqual([{ cameras: 1, timesNormal: 1.6, queue: 0 }])
    await look(2)
    expect(stopped).toHaveLength(1)
    await look()
    expect(stopped).toHaveLength(2)
  })

  it('recovers after three calm readings; just under the limit is not calm', async () => {
    await held()
    load = [camera(1, 70)]
    await look(5)
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    load = [camera(1, 50, { queueDepth: 3 })]
    await look(5)
    expect(guard.holding).toBe(true)
    load = [camera(1, 60, { queueDepth: 2 })]
    await look(2)
    expect(guard.holding).toBe(true)
    await look()
    expect(guard.holding).toBe(false)
  })

  it('a camera that wakes up with a slower model is not a slow node', async () => {
    load = [camera(1, 20), camera(2, 90, { active: false })]
    await look()
    running = 1
    load = [camera(1, 20), camera(2, 90)]
    await look(5)
    expect(guard.holding).toBe(false)
  })

  it('the old numbers of a camera at rest say nothing, and neither does one never seen', async () => {
    await converting()
    load = [camera(1, 50), camera(2, 400, { active: false }), camera(3, 400)]
    await look(5)
    expect(guard.holding).toBe(false)
  })

  it('a camera at rest does not hide one that is slow', async () => {
    load = [camera(1, 50), camera(2, 50)]
    await look()
    running = 1
    load = [camera(1, 80), camera(2, 50, { active: false })]
    await look(3)
    expect(guard.holding).toBe(true)
  })

  it('what is slow while a film is converted, or shortly after, never becomes the normal', async () => {
    await held()
    running = 0
    await look(QUIET_MS / READ_EVERY_MS - 1)
    running = 1
    await look(3)
    expect(guard.holding).toBe(true)
    expect(stopped).toHaveLength(1)
  })

  it('a node that is slower for good is released once no film has been converted for a while', async () => {
    await held()
    running = 0
    load = [camera(1, 80, { queueDepth: 4 })]
    await look(QUIET_MS / READ_EVERY_MS + 3)
    expect(guard.holding).toBe(false)
  })

  it('slow with nothing converted holds nothing', async () => {
    await look()
    load = [camera(1, 50, { queueDepth: 9 })]
    await look(5)
    expect(guard.holding).toBe(false)
  })

  it('a reading that failed counts for neither side', async () => {
    await converting()
    load = [camera(1, 80)]
    await look(2)
    load = new Error('away')
    await look(5)
    expect(guard.holding).toBe(false)
    load = [camera(1, 80)]
    await look()
    expect(guard.holding).toBe(true)
    load = new Error('away')
    await look(5)
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    expect(logger.lines.filter((line) => line.message.includes('cannot be read'))).toHaveLength(2)
  })

  it('a camera that has inferred nothing yet reports 0, which is not a time', async () => {
    load = [camera(1, 0)]
    await converting()
    load = [camera(1, 50)]
    await look(5)
    load = [camera(1, 0)]
    await look(5)
    expect(guard.holding).toBe(false)
  })

  it('does not hold for ever on a detection that is gone', async () => {
    await held()
    load = new Error('no provider')
    await look(BLIND_MS / READ_EVERY_MS - 1)
    expect(guard.holding).toBe(true)
    await look()
    expect(guard.holding).toBe(false)
  })

  it('a node without detection has no guard', async () => {
    load = new Error('no provider')
    running = 2
    await look(10)
    load = []
    await look(10)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('a reading that never comes back does not stop the next ones', async () => {
    let reads = 0
    const stuck = new DetectionGuard({
      read: () => {
        reads += 1
        return new Promise(() => undefined)
      },
      ...{ running: () => 1, stopNewest: () => undefined, logger },
      ...{ now: () => clock, timeoutMs: 5 },
    })
    await stuck.look()
    await stuck.look()
    expect(reads).toBe(2)
  })
})
