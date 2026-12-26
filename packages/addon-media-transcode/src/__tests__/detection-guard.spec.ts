import { beforeEach, describe, expect, it } from 'vitest'
import {
  BLIND_MS,
  type CameraLoad,
  DetectionGuard,
  QUIET_MS,
  READ_EVERY_MS,
  ROW_GAP_MS,
} from '../detection-guard.js'
import { type RecordingLogger, recordingLogger } from './fixtures.js'

/** What one camera does between two readings; at rest unless it is named. */
interface Work {
  readonly ms?: number
  readonly answered?: number
  readonly unanswered?: number
  readonly dropped?: number
}

describe('conversions give way to detection', () => {
  let clock: number
  let counters: Map<number, CameraLoad>
  let away: boolean
  let reads: number
  let running: number
  let enabled: boolean
  let stopped: Readonly<Record<string, unknown>>[]
  let logger: RecordingLogger
  let guard: DetectionGuard

  beforeEach(() => {
    clock = 1_700_000_000_000
    counters = new Map()
    away = false
    reads = 0
    running = 0
    enabled = true
    stopped = []
    logger = recordingLogger()
    guard = new DetectionGuard({
      read: async () => {
        reads += 1
        if (away) throw new Error('away')
        return [...counters.values()]
      },
      running: () => running,
      enabled: () => enabled,
      stopNewest: (detail) => {
        stopped.push(detail)
        running -= 1
      },
      logger,
      now: () => clock,
      timeoutMs: 20,
    })
  })

  const zero = { answered: 0, answeredMs: 0, unanswered: 0, dropped: 0 }
  /** Ten seconds of work by the cameras named, then a reading; as many times as asked. */
  const look = async (work: Readonly<Record<number, Work>>, times = 1): Promise<void> => {
    for (let i = 0; i < times; i += 1) {
      for (const [id, old] of counters) counters.set(id, { ...old, active: false })
      for (const [key, camera] of Object.entries(work)) {
        const deviceId = Number(key)
        const { ms = 50, answered = 50, unanswered = 0, dropped = 0 } = camera
        const old = counters.get(deviceId) ?? { deviceId, active: true, ...zero }
        counters.set(deviceId, {
          ...{ deviceId, active: true, answered: old.answered + answered },
          answeredMs: old.answeredMs + answered * ms,
          unanswered: old.unanswered + unanswered,
          dropped: old.dropped + dropped,
        })
      }
      clock += READ_EVERY_MS
      await guard.look()
    }
  }
  /** The normal is known, and films are converted since before the last reading. */
  const converting = async (work: Readonly<Record<number, Work>>, films = 1): Promise<void> => {
    await look(work, 3)
    running = films
    await look(work)
  }
  const held = async (films = 1): Promise<void> => {
    await converting({ 1: {} }, films)
    await look({ 1: { ms: 80 } }, 3)
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
  }

  it('lets the measured load of two conversions pass, and exactly the limit', async () => {
    await converting({ 1: {} }, 2)
    await look({ 1: { ms: 73 } }, 6)
    await look({ 1: { ms: 75 } }, 6)
    expect(guard.holding).toBe(false)
  })

  it('three slow stretches in a row: new conversions wait, and the log says so', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 80 } }, 2)
    await look({ 1: {} })
    await look({ 1: { ms: 80 } }, 2)
    expect(guard.holding).toBe(false)
    await look({ 1: { ms: 80 } })
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    expect(logger.lines).toMatchObject([
      { level: 'warn', message: expect.stringContaining('new conversions wait') },
    ])
  })

  it('more cameras make each other wait: that is no film’s fault', async () => {
    // One camera takes 50 ms, three take 90 each: they share the engine.
    const three = { 1: { ms: 90 }, 2: { ms: 90 }, 3: { ms: 90 } }
    await look(three, 3)
    await converting({ 1: {} })
    await look(three, 8)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
    // And what is slow for three is judged against three.
    await look({ 1: { ms: 150 }, 2: { ms: 150 }, 3: { ms: 150 } }, 3)
    expect(guard.holding).toBe(true)
  })

  it('a number of cameras never seen without a film says nothing', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 90 }, 2: { ms: 90 } }, 8)
    expect(guard.holding).toBe(false)
  })

  it('a stretch in which another camera went to rest is not one of the cameras left', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 90 }, 2: { ms: 90 } })
    // Read as one camera, made with two.
    await look({ 1: { ms: 90 } })
    await look({ 1: { ms: 90 } }, 2)
    expect(guard.holding).toBe(false)
    await look({ 1: { ms: 90 } })
    expect(guard.holding).toBe(true)
  })

  it('a camera with a slower model in the place of another is not a slow node', async () => {
    await look({ 2: { ms: 200 } }, 3)
    await converting({ 1: {} })
    await look({ 2: { ms: 200 } }, 6)
    expect(guard.holding).toBe(false)
  })

  it('frames that get no detection are slow, against what is normal for the node', async () => {
    // A node that always skips a third of its frames.
    await converting({ 1: { answered: 50, dropped: 25 } })
    await look({ 1: { answered: 48, dropped: 30 } }, 5)
    expect(guard.holding).toBe(false)
    await look({ 1: { answered: 30, dropped: 45 } }, 3)
    expect(guard.holding).toBe(true)
  })

  it.each([
    ['whose normal is known', true],
    ['never seen without a film', false],
  ])('an engine that stops answering is slow, for a node %s', async (_what, known) => {
    if (known) await converting({ 1: {} })
    else running = 1
    await look({ 1: { answered: 0, unanswered: 6 } }, 4)
    expect(guard.holding).toBe(true)
  })

  it('one hiccup counts once, however long it stays in the runner’s own mean', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 900 } })
    await look({ 1: {} }, 5)
    expect(guard.holding).toBe(false)
  })

  it('no new inference is no new evidence', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 80 } }, 2)
    await look({ 1: { answered: 0 } }, 3)
    expect(guard.holding).toBe(false)
    await look({ 1: { ms: 80 } })
    expect(guard.holding).toBe(true)
  })

  it('readings far apart are not in a row', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 80 } }, 2)
    await look({ 1: { answered: 0 } }, ROW_GAP_MS / READ_EVERY_MS)
    await look({ 1: { ms: 80 } }, 2)
    expect(guard.holding).toBe(false)
  })

  it('a stretch that began before the film does not count against it', async () => {
    await look({ 1: {} }, 3)
    running = 1
    await look({ 1: { ms: 80 } }, 3)
    expect(guard.holding).toBe(false)
    await look({ 1: { ms: 80 } })
    expect(guard.holding).toBe(true)
  })

  it('stops one film after three more slow stretches, the next only after three of its own', async () => {
    await held(2)
    await look({ 1: { ms: 80 } }, 2)
    expect(stopped).toEqual([])
    await look({ 1: { ms: 80 } })
    expect(stopped).toMatchObject([{ cameras: 1, timesNormal: 1.6 }])
    // It helped: what was slow before it stopped is not held against the other.
    await look({ 1: {} }, 2)
    await look({ 1: { ms: 80 } }, 2)
    expect(stopped).toHaveLength(1)
    await look({ 1: { ms: 80 } })
    expect(stopped).toHaveLength(2)
  })

  it('recovers after three calm stretches; just under the limit is not calm', async () => {
    await held()
    await look({ 1: { ms: 70 } }, 5)
    expect(guard.holding).toBe(true)
    await look({ 1: { ms: 60, answered: 50, dropped: 9 } }, 5)
    expect(guard.holding).toBe(true)
    await look({ 1: { ms: 60 } }, 2)
    expect(guard.holding).toBe(true)
    await look({ 1: { ms: 60 } })
    expect(guard.holding).toBe(false)
  })

  it('a node where no camera is active any more is calm', async () => {
    await held()
    await look({}, 4)
    expect(guard.holding).toBe(false)
  })

  it('a hold ends though the only camera left has no normal', async () => {
    await held()
    // Too few frames to say anything about the lost ones either.
    await look({ 9: { ms: 400, answered: 4 } }, BLIND_MS / READ_EVERY_MS - 1)
    expect(guard.holding).toBe(true)
    await look({ 9: { ms: 400, answered: 4 } }, 2)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('what is slow while a film is converted, or shortly after, never becomes the normal', async () => {
    await held()
    running = 0
    await look({ 1: { ms: 80 } }, QUIET_MS / READ_EVERY_MS - 1)
    running = 1
    await look({ 1: { ms: 80 } }, 4)
    expect(guard.holding).toBe(true)
    expect(stopped).toHaveLength(1)
  })

  it('a node that is slower for good is released once no film has been converted for a while', async () => {
    await held()
    running = 0
    await look({ 1: { ms: 80 } }, QUIET_MS / READ_EVERY_MS + 10)
    expect(guard.holding).toBe(false)
  })

  it('a runner that started again is not compared with the one before', async () => {
    await converting({ 1: {}, 2: {} })
    await look({ 1: { ms: 80 }, 2: { ms: 80 } }, 2)
    counters.set(1, { deviceId: 1, active: true, ...zero })
    // Its answers went back, its lost frames did not: together they would look like many lost.
    await look({ 1: { answered: 10, dropped: 60 }, 2: { answered: 400 } })
    expect(guard.holding).toBe(false)
  })

  it('a reading that failed counts for neither side', async () => {
    await converting({ 1: {} })
    await look({ 1: { ms: 80 } }, 2)
    away = true
    await look({ 1: { ms: 80 } }, 3)
    expect(guard.holding).toBe(false)
    away = false
    await look({ 1: { ms: 80 } })
    expect(guard.holding).toBe(true)
    away = true
    await look({ 1: {} }, 5)
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    expect(logger.lines.filter((line) => line.message.includes('cannot be read'))).toHaveLength(2)
  })

  it('does not hold for ever on a detection that is gone', async () => {
    await held()
    away = true
    await look({}, BLIND_MS / READ_EVERY_MS - 1)
    expect(guard.holding).toBe(true)
    await look({})
    expect(guard.holding).toBe(false)
  })

  it('a node without detection has no guard', async () => {
    away = true
    running = 2
    await look({}, 10)
    away = false
    await look({}, 10)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('reads nothing while conversion is switched off, except for films still open', async () => {
    await held()
    enabled = false
    const before = reads
    await look({ 1: { ms: 80 } })
    expect(reads).toBe(before + 1)
    running = 0
    await look({ 1: { ms: 80 } }, 5)
    expect(reads).toBe(before + 1)
    expect(guard.holding).toBe(false)
  })

  it('a reading that never comes back does not stop the next ones', async () => {
    let asked = 0
    const stuck = new DetectionGuard({
      read: () => {
        asked += 1
        return new Promise(() => undefined)
      },
      ...{ running: () => 1, enabled: () => true, stopNewest: () => undefined, logger },
      ...{ now: () => clock, timeoutMs: 5 },
    })
    await stuck.look()
    await stuck.look()
    expect(asked).toBe(2)
  })
})
