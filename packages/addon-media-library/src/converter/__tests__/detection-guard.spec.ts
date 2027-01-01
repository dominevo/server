import {
  DETECTION_BLIND_MS as BLIND_MS,
  type CameraLoad,
  DETECTION_QUIET_MS as QUIET_MS,
  DETECTION_READ_EVERY_MS as READ_EVERY_MS,
  DETECTION_ROW_GAP_MS as ROW_GAP_MS,
} from '@dominevo/types/node'
import { beforeEach, describe, expect, it } from 'vitest'
import { DetectionGuard } from '../detection-guard.js'
import { type RecordingLogger, recordingLogger } from './fixtures.js'

/** What one camera does between two readings; at rest unless it is named. */
interface Work {
  readonly ms?: number
  readonly answered?: number
  readonly unanswered?: number
  readonly shed?: number
  readonly superseded?: number
}

describe('conversions give way to detection', () => {
  let clock: number
  let counters: Map<number, CameraLoad>
  let away: boolean
  let reads: number
  let running: number
  let background: boolean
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
    background = false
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
      backgroundWorking: () => background,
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

  const zero = { answered: 0, answeredMs: 0, unanswered: 0, shed: 0, superseded: 0 }
  /** Ten seconds of work by the cameras named, then a reading; as many times as asked. */
  const look = async (work: Readonly<Record<number, Work>>, times = 1): Promise<void> => {
    for (let i = 0; i < times; i += 1) {
      for (const [id, old] of counters) counters.set(id, { ...old, active: false })
      for (const [key, camera] of Object.entries(work)) {
        const deviceId = Number(key)
        const { ms = 50, answered = 50, unanswered = 0, shed = 0, superseded = 0 } = camera
        const old = counters.get(deviceId) ?? { deviceId, active: true, ...zero }
        counters.set(deviceId, {
          ...{ deviceId, active: true, answered: old.answered + answered },
          answeredMs: old.answeredMs + answered * ms,
          unanswered: old.unanswered + unanswered,
          shed: old.shed + shed,
          superseded: old.superseded + superseded,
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

  it('slowness while only background work runs holds that work, not the films', async () => {
    await look({ 1: {} }, 3)
    running = 1
    background = true
    await look({ 1: {} })
    await look({ 1: { ms: 80 } }, 3)
    expect(guard.holding).toBe(false)
    expect(guard.holdingBackground).toBe(true)
    expect(stopped).toEqual([])
    running = 0
    background = false
    await look({ 1: {} }, 4)
    expect(guard.holdingBackground).toBe(false)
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

  it('frames that get no detection are slow, against what is normal for the camera', async () => {
    // A camera that always skips a third of its frames.
    await converting({ 1: { answered: 50, superseded: 25 } })
    await look({ 1: { answered: 48, superseded: 30 } }, 5)
    expect(guard.holding).toBe(false)
    await look({ 1: { answered: 30, shed: 20, superseded: 25 } }, 3)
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

  it('each camera is compared with what it loses itself: the lossy one may have more to do', async () => {
    const lossy = { answered: 20, shed: 10, superseded: 30 }
    await converting({ 1: {}, 2: { answered: 2, superseded: 6 } })
    // Two thirds of its frames instead of three quarters, but many more of them.
    await look({ 1: {}, 2: lossy }, 6)
    expect(guard.holding).toBe(false)
    // And the camera that loses nothing is slow when it does.
    await look({ 1: { answered: 20, superseded: 30 }, 2: { answered: 2, superseded: 6 } }, 3)
    expect(guard.holding).toBe(true)
  })

  it('A: another camera, that always loses frames, wakes up in the place of one', async () => {
    await converting({ 1: {} })
    await look({ 2: { answered: 20, superseded: 30 } }, 8)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('B: a camera that detects by itself never asks the engine, so it loses nothing', async () => {
    await converting({ 1: {}, 5: { answered: 0 } })
    await look({ 1: {}, 5: { answered: 0, superseded: 80 } }, 8)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('B: neither does one that asked it before', async () => {
    await converting({ 1: {}, 5: {} })
    await look({ 1: {}, 5: { answered: 0, superseded: 80 } }, 8)
    expect(guard.holding).toBe(false)
  })

  it('C: an engine that answers nothing just after a restart refuses films, and ends none', async () => {
    running = 1
    await look({ 1: { answered: 0, unanswered: 6 } }, 12)
    expect(guard.holding).toBe(true)
    expect(stopped).toEqual([])
    // It has loaded; nobody knows its normal, so the hold ends for want of a judgement.
    await look({ 1: {} }, BLIND_MS / READ_EVERY_MS)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
  })

  it('C: it does not hold for ever once the films are closed', async () => {
    running = 1
    await look({ 1: { answered: 0, unanswered: 2 } }, 5)
    expect(guard.holding).toBe(true)
    running = 0
    await look({ 1: { answered: 0, unanswered: 2 } }, BLIND_MS / READ_EVERY_MS + 1)
    expect(guard.holding).toBe(false)
  })

  it('C: with a known normal it ends one', async () => {
    await converting({ 1: {} })
    await look({ 1: { answered: 0, unanswered: 6 } }, 6)
    expect(stopped).toHaveLength(1)
  })

  it('D: a camera that was never timed says nothing about a hold', async () => {
    // Seen without a film, with too few inferences for a time: only what it loses is known.
    await look({ 9: { answered: 2, superseded: 4 } }, 3)
    await held()
    await look({ 9: { ms: 400, superseded: 100 } }, 6)
    expect(guard.holding).toBe(true)
    await look({ 8: { ms: 400 } }, 6)
    expect(guard.holding).toBe(true)
    await look({ 1: {} }, 4)
    expect(guard.holding).toBe(false)
  })

  it('E: a film opened at once after a restart has no normal to be judged by', async () => {
    running = 1
    await look({ 1: { ms: 400 } }, 20)
    expect(guard.holding).toBe(false)
    expect(stopped).toEqual([])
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
    await look({ 1: { ms: 60, answered: 50, superseded: 9 } }, 5)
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
    await look({ 1: { answered: 10, superseded: 60 }, 2: { answered: 400 } })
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
