/**
 * How the detection of a node does, compared with what is normal for it (D1282). Read by whatever gives
 * way to the cameras: the conversions of films and the conversions of live pictures.
 *
 * A camera is compared with ITSELF, with the SAME cameras active: they run different models, and they
 * wait for each other in the engine, so another camera that wakes up, or a heavier one in the place of a
 * light one, makes all of them slower with no conversion to blame. The same goes for the frames it loses: some cameras always lose many.
 *
 * The runner counts from the start of each camera. What is judged is the difference between two
 * readings, so an inference counts once and an old one never.
 */
import type { z } from 'zod'
import type { CameraMetricsWithDeviceIdSchema } from '../capabilities/schemas/orchestrator-metrics.js'
import type { IScopedLogger } from '../interfaces/logging.js'
import { errMsg } from '../utils/err-msg.js'

/** How often the conversions of films look. Who reads more often is told of stretches this long too. */
export const DETECTION_READ_EVERY_MS = 10_000
/** This many readings in a row change something, in either direction. */
export const DETECTION_IN_A_ROW = 3
/** Readings further apart than this are not in a row. */
export const DETECTION_ROW_GAP_MS = 60_000
/** Slow: this many times the normal inference time. */
const SLOW_FACTOR = 1.5
/** Slow: this much more of the frames got no detection than normal. */
const SLOW_LOST = 0.2
/** Normal again: well under what counts as slow, or it would swing between the two. */
const CALM_FACTOR = 1.2
const CALM_LOST = 0.1
/**
 * Slower than the 1.3 times a node bears, and this much more lost: the measured slow stretches lost one
 * frame in eight.
 */
const STRAINED_FACTOR = 1.35
const STRAINED_LOST = 0.05
/** One lost frame in a reading is a matter of chance, and so are three in a row of readings. */
const FEWEST_LOST = 2
const FEWEST_LOST_ROW = 4
/** Over a row the lost frames must also be this many standard deviations over what is lost anyway. */
const DEVIATIONS = 4
/** A healthy camera loses one frame in a hundred. */
const LOST_ANYWAY = 0.01
/** The normals of so many sets of cameras are kept, those that were met last. */
const SETS_KEPT = 64
/** Fewer inferences, or fewer frames, of a camera between two readings say nothing about it. */
const FEWEST_ANSWERS = 3
const FEWEST_FRAMES = 5
/** Without a conversion for this long, what the cameras report is their normal. */
export const DETECTION_QUIET_MS = 60_000
/** Nothing is held back on a judgement older than this: the node may run no detection any more. */
export const DETECTION_BLIND_MS = 5 * 60_000
/**
 * A stretch this long is judged with what is in it. A shorter one waits for enough frames of each camera
 * that asks the engine: who reads often must not judge on two of them.
 */
const LONG_ENOUGH_MS = 8_000
/** How much ten quiet seconds move the normal, however often it is read. */
const LEARN = 0.2
const LEARN_MS = 10_000
const READ_TIMEOUT_MS = 5_000

/** The counters run from when the runner took the camera. */
export interface CameraLoad {
  readonly deviceId: number
  /** Whether it is running detection now. */
  readonly active: boolean
  readonly answered: number
  readonly answeredMs: number
  /** The engine was asked, and timed out or failed. */
  readonly unanswered: number
  /** Refused by the engine because it was full. */
  readonly shed: number
  /** Never asked: a newer frame came first. */
  readonly superseded: number
}

/** The counters of every camera of a node, as its runner reports them. */
export function cameraLoadsOf(
  cameras: readonly z.infer<typeof CameraMetricsWithDeviceIdSchema>[],
): readonly CameraLoad[] {
  return cameras.map(({ deviceId, phase, inference }) => {
    if (inference === undefined)
      throw new Error('the pipeline on this node is too old to report its inferences')
    return { deviceId, active: phase === 'active', ...inference }
  })
}

export interface DetectionLoadWatchDeps {
  /** The cameras whose detection runs on this node; it throws when that cannot be read. */
  readonly read: () => Promise<readonly CameraLoad[]>
  /** How many of the conversions that give way run now. */
  readonly running: () => number
  /** Said in the log when the load cannot be read. */
  readonly unreadable: string
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeoutMs?: number
}

/** What happened between two readings with the same cameras active. */
interface Stretch {
  readonly cameras: number
  /** Which cameras: the key of their normal. */
  readonly set: string
  /** The mean inference time of each camera that had enough of them. */
  readonly ms: ReadonlyMap<number, number>
  /** The frames of each camera that had enough of them, and how many got no detection. */
  readonly frames: ReadonlyMap<number, { readonly all: number; readonly lost: number }>
  /** The engine was asked, and answered nothing at all. */
  readonly silent: boolean
  /** Every camera that asked the engine has enough of both. */
  readonly full: boolean
}

/** A value, and how much quiet time it was learned from. */
interface Learnt {
  readonly value: number
  readonly overMs: number
}

/** The counters at one moment. */
interface Counters {
  readonly cameras: readonly CameraLoad[]
  readonly at: number
}

/** What is normal for each camera, with a given set of them active. */
interface Normal {
  /** It held something back for too long: the next quiet time replaces it. */
  readonly suspect: boolean
  readonly ms: ReadonlyMap<number, Learnt>
  /** The part of its frames that gets no detection. */
  readonly lost: ReadonlyMap<number, Learnt>
}

export interface LoadJudgement {
  /**
   * `silent`: slow, with no normal to say that it is not always so. `strained`: neither the time nor the
   * lost frames say it alone, but it is slower and loses more frames than normal. Nothing that runs is
   * ended for these two.
   */
  readonly verdict: 'slow' | 'strained' | 'silent' | 'calm' | 'between'
  readonly detail: Readonly<Record<string, unknown>>
}

/** One reading, and what it says. */
export interface LoadReading {
  /**
   * `null`: nothing to compare with, not enough frames yet, or nobody could say. It counts for neither side.
   */
  readonly judgement: LoadJudgement | null
  /**
   * The same over the last {@link DETECTION_READ_EVERY_MS} at least, for who reads more often: `null` until
   * that has passed. A few inferences are never even, so a short stretch cannot say that it is over.
   */
  readonly longer: LoadJudgement | null
  /**
   * The last {@link DETECTION_IN_A_ROW} judged stretches as one, `slow` or `strained` only when frames were
   * lost, more than chance explains. The time alone never says it here: the same cameras take three times
   * as long, for half a minute, when they see more, and lose nothing.
   */
  readonly row: LoadJudgement | null
  /** Cameras had their inferences timed, and nothing says what is normal for them. */
  readonly noNormal: boolean
  readonly running: number
  /** One ran at both ends of the stretch: what it did to the cameras is in there. */
  readonly ranThroughout: boolean
  readonly at: number
}

const hundredths = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 100) / 100
/** The plain mean of the first ten seconds, then a slow one. */
const learnt = (before: Learnt | undefined, value: number, tookMs: number): Learnt => {
  const newMs = Math.min(tookMs, LEARN_MS)
  if (before === undefined) return { value, overMs: newMs }
  const overMs = before.overMs + newMs
  const plain = before.overMs < LEARN_MS && overMs > 0 ? newMs / overMs : 0
  const weight = Math.max(plain, (LEARN * newMs) / LEARN_MS)
  return {
    value: before.value + (value - before.value) * weight,
    overMs,
  }
}
/** `undefined`: seen for a moment only. The first inferences after a start are slow. */
const known = (learned: Learnt | undefined): number | undefined =>
  learned !== undefined && learned.overMs >= LONG_ENOUGH_MS ? learned.value : undefined

/** `null`: other cameras were active, or a counter began again; the two cannot be compared. */
function stretchOf(from: readonly CameraLoad[], to: readonly CameraLoad[]): Stretch | null {
  const before = new Map(from.filter((camera) => camera.active).map((c) => [c.deviceId, c]))
  const active = to.filter((camera) => camera.active)
  if (active.length !== before.size) return null
  const ms = new Map<number, number>()
  const frames = new Map<number, { all: number; lost: number }>()
  let answered = 0
  let unanswered = 0
  let full = true
  for (const camera of active) {
    const old = before.get(camera.deviceId)
    if (old === undefined) return null
    const more = {
      answered: camera.answered - old.answered,
      answeredMs: camera.answeredMs - old.answeredMs,
      unanswered: camera.unanswered - old.unanswered,
      shed: camera.shed - old.shed,
      superseded: camera.superseded - old.superseded,
    }
    if (Object.values(more).some((value) => value < 0)) return null
    if (more.answered >= FEWEST_ANSWERS) ms.set(camera.deviceId, more.answeredMs / more.answered)
    answered += more.answered
    unanswered += more.unanswered
    // A camera that detects by itself skips frames too, and never asks the engine.
    const asked = more.answered + more.unanswered + more.shed
    const all = asked + more.superseded
    if (asked > 0 && all >= FEWEST_FRAMES)
      frames.set(camera.deviceId, { all, lost: all - more.answered })
    if (asked > 0 && !(ms.has(camera.deviceId) && frames.has(camera.deviceId))) full = false
  }
  const set = active
    .map(({ deviceId }) => deviceId)
    .sort((a, b) => a - b)
    .join()
  return { cameras: active.length, set, ms, frames, silent: answered === 0 && unanswered > 0, full }
}

/** Reads the load of a node's detection, learns its normal, and judges one stretch at a time. */
export class DetectionLoadWatch {
  /** By the set of active cameras, in this process only; the one met last is the last. */
  private readonly normal = new Map<string, Normal>()
  private last: Counters | null = null
  private lastLonger: Counters | null = null
  /** Where the last judged stretches began. */
  private rowFrom: readonly Counters[] = []
  private ranAtLast = false
  private lastRunningAt: number | null = null
  private readable = true

  constructor(private readonly deps: DetectionLoadWatchDeps) {}

  /** What was read last is not compared with what comes next. */
  forget(): void {
    this.last = null
    this.lastLonger = null
    this.rowFrom = []
  }

  /** What is normal is doubted: the next quiet time is learned instead of it, not added to it. */
  suspectNormals(): void {
    for (const [set, normal] of this.normal) this.normal.set(set, { ...normal, suspect: true })
  }

  /** One reading. The caller never asks for two at a time. */
  async look(): Promise<LoadReading> {
    if (this.deps.running() > 0) this.lastRunningAt = this.deps.now()
    const cameras = await this.read()
    const at = this.deps.now()
    const running = this.deps.running()
    if (running > 0) this.lastRunningAt = at
    const ranThroughout = this.ranAtLast && running > 0
    this.ranAtLast = running > 0
    const said =
      cameras === null
        ? { judgement: null, longer: null, row: null, noNormal: false }
        : this.compare({ cameras, at }, running)
    return { ...said, running, ranThroughout, at }
  }

  private compare(
    now: Counters,
    running: number,
  ): Pick<LoadReading, 'judgement' | 'longer' | 'row' | 'noNormal'> {
    const { last } = this
    const stretch = last === null ? null : stretchOf(last.cameras, now.cameras)
    if (last === null || stretch === null) {
      // The next one begins here, and so does the longer one: other cameras were active before.
      this.last = now
      this.lastLonger = now
      this.rowFrom = []
      return { judgement: null, longer: null, row: null, noNormal: false }
    }
    const tookMs = now.at - last.at
    const enough = stretch.full || tookMs >= LONG_ENOUGH_MS
    let judgement: LoadJudgement | null = null
    let row: LoadJudgement | null = null
    if (enough) {
      this.last = now
      // It must have been quiet since before the stretch began, not only at its end.
      if (this.lastRunningAt === null || last.at - this.lastRunningAt >= DETECTION_QUIET_MS)
        this.learn(stretch, tookMs)
      judgement = this.judge(stretch, running)
      if (judgement !== null) row = this.judgeRow(last, now, running)
    }
    const noNormal = enough && judgement === null && stretch.ms.size > 0
    return { judgement, longer: this.compareLonger(now, running), row, noNormal }
  }

  private judgeRow(from: Counters, now: Counters, running: number): LoadJudgement | null {
    this.rowFrom = [...this.rowFrom, from].slice(-DETECTION_IN_A_ROW)
    const first = this.rowFrom[0]
    if (first === undefined || this.rowFrom.length < DETECTION_IN_A_ROW) return null
    const stretch = stretchOf(first.cameras, now.cameras)
    return stretch === null ? null : this.judge(stretch, running, true)
  }

  private compareLonger(now: Counters, running: number): LoadJudgement | null {
    const from = this.lastLonger
    if (from !== null && now.at - from.at < DETECTION_READ_EVERY_MS) return null
    this.lastLonger = now
    const stretch = from === null ? null : stretchOf(from.cameras, now.cameras)
    return stretch === null ? null : this.judge(stretch, running)
  }

  /** `null`: nobody could say. It is not "no load", and it counts for neither side. */
  private async read(): Promise<readonly CameraLoad[] | null> {
    let timer: NodeJS.Timeout | undefined
    try {
      const cameras = await Promise.race([
        this.deps.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('the detection did not answer in time')),
            this.deps.timeoutMs ?? READ_TIMEOUT_MS,
          )
        }),
      ])
      if (!this.readable) this.deps.logger.info('the load of the detection can be read again')
      this.readable = true
      return cameras
    } catch (error) {
      if (this.readable)
        this.deps.logger.info(this.deps.unreadable, { meta: { error: errMsg(error) } })
      this.readable = false
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /** `null`: nothing to compare with, so it says neither slow nor calm. */
  private judge(
    { cameras, set, ms, frames, silent }: Stretch,
    running: number,
    asRow = false,
  ): LoadJudgement | null {
    const normal = this.normal.get(set)

    let nowMs = 0
    let normalMs = 0
    for (const [deviceId, time] of ms) {
      const usual = known(normal?.ms.get(deviceId))
      if (usual === undefined) continue
      nowMs += time
      normalMs += usual
    }
    const factor = normalMs > 0 ? nowMs / normalMs : null
    let all = 0
    let lost = 0
    let normallyLost = 0
    let lostAnyway = 0
    for (const [deviceId, camera] of frames) {
      const usual = known(normal?.lost.get(deviceId))
      if (usual === undefined) continue
      all += camera.all
      lost += camera.lost
      normallyLost += usual * camera.all
      lostAnyway += Math.max(usual, LOST_ANYWAY) * camera.all
    }
    const moreLost = all > 0 ? (lost - normallyLost) / all : null
    const detail = {
      ...{ cameras, timesNormal: hundredths(factor) },
      lost: hundredths(all > 0 ? lost / all : null),
      normallyLost: hundredths(all > 0 ? normallyLost / all : null),
    }
    const losing = asRow
      ? lost >= FEWEST_LOST_ROW && lost > lostAnyway + DEVIATIONS * Math.sqrt(lostAnyway)
      : lost >= FEWEST_LOST
    const late = !asRow && factor !== null && factor > SLOW_FACTOR
    if (late || (moreLost !== null && moreLost > SLOW_LOST && (losing || !asRow)))
      return { verdict: 'slow', detail }
    if (silent && moreLost === null && running > 0) return { verdict: 'silent', detail }
    if (cameras === 0) return { verdict: 'calm', detail }
    // Frames that are not lost can still be slow: without a time, nobody can say that it is over.
    if (factor === null) return null
    if (factor > STRAINED_FACTOR && losing && moreLost !== null && moreLost > STRAINED_LOST)
      return { verdict: 'strained', detail }
    const calm = factor <= CALM_FACTOR && (moreLost ?? 0) <= CALM_LOST
    return { verdict: calm ? 'calm' : 'between', detail }
  }

  private learn({ set, ms, frames }: Stretch, tookMs: number): void {
    const old = this.normal.get(set)
    const before = old?.suspect === true ? undefined : old
    const times = new Map(before?.ms)
    for (const [deviceId, time] of ms)
      times.set(deviceId, learnt(times.get(deviceId), time, tookMs))
    const losses = new Map(before?.lost)
    for (const [deviceId, { all, lost }] of frames)
      losses.set(deviceId, learnt(losses.get(deviceId), lost / all, tookMs))
    // A quiet time in which nothing was measured replaces nothing.
    if (ms.size === 0 && frames.size === 0) return
    this.normal.delete(set)
    this.normal.set(set, { ms: times, lost: losses, suspect: false })
    for (const oldest of this.normal.keys()) {
      if (this.normal.size <= SETS_KEPT) break
      this.normal.delete(oldest)
    }
  }
}
