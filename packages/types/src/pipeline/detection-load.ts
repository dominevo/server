/**
 * How the detection of a node does, compared with what is normal for it (D1282). Read by whatever gives
 * way to the cameras: the conversions of films and the conversions of live pictures.
 *
 * A camera is compared with ITSELF, with as many cameras active: they run different models, and they
 * wait for each other in the engine, so another camera that wakes up makes all of them slower with no
 * conversion to blame. The same goes for the frames it loses: some cameras always lose many.
 *
 * The runner counts from the start of each camera. What is judged is the difference between two
 * readings, so an inference counts once and an old one never.
 */
import type { z } from 'zod'
import type { CameraMetricsWithDeviceIdSchema } from '../capabilities/schemas/orchestrator-metrics.js'
import type { IScopedLogger } from '../interfaces/logging.js'
import { errMsg } from '../utils/err-msg.js'

/** How often the ones that give way look. */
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
/** Fewer inferences, or fewer frames, of a camera between two readings say nothing about it. */
const FEWEST_ANSWERS = 3
const FEWEST_FRAMES = 5
/** Without a conversion for this long, what the cameras report is their normal. */
export const DETECTION_QUIET_MS = 60_000
/** Nothing is held back on a judgement older than this: the node may run no detection any more. */
export const DETECTION_BLIND_MS = 5 * 60_000
/** How much one quiet reading moves the normal. */
const LEARN = 0.2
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
  /** The mean inference time of each camera that had enough of them. */
  readonly ms: ReadonlyMap<number, number>
  /** The frames of each camera that had enough of them, and how many got no detection. */
  readonly frames: ReadonlyMap<number, { readonly all: number; readonly lost: number }>
  /** The engine was asked, and answered nothing at all. */
  readonly silent: boolean
}

/** What is normal for each camera, with a given number of them active. */
interface Normal {
  readonly ms: ReadonlyMap<number, number>
  /** The part of its frames that gets no detection. */
  readonly lost: ReadonlyMap<number, number>
}

export interface LoadJudgement {
  /** `silent`: slow, with no normal to say that it is not always so; nothing that runs is ended for it. */
  readonly verdict: 'slow' | 'silent' | 'calm' | 'between'
  readonly detail: Readonly<Record<string, unknown>>
}

/** One reading, and what it says. */
export interface LoadReading {
  /** `null`: nothing to compare with, or nobody could say. It counts for neither side. */
  readonly judgement: LoadJudgement | null
  /** Cameras had their inferences timed, and nothing says what is normal for them. */
  readonly noNormal: boolean
  readonly running: number
  /** One ran at both ends of the stretch: what it did to the cameras is in there. */
  readonly ranThroughout: boolean
  readonly at: number
}

const hundredths = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 100) / 100
const learnt = (before: number | undefined, value: number): number =>
  before === undefined ? value : before + (value - before) * LEARN

/** `null`: other cameras were active, or a counter began again; the two cannot be compared. */
function stretchOf(from: readonly CameraLoad[], to: readonly CameraLoad[]): Stretch | null {
  const before = new Map(from.filter((camera) => camera.active).map((c) => [c.deviceId, c]))
  const active = to.filter((camera) => camera.active)
  if (active.length !== before.size) return null
  const ms = new Map<number, number>()
  const frames = new Map<number, { all: number; lost: number }>()
  let answered = 0
  let unanswered = 0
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
  }
  return { cameras: active.length, ms, frames, silent: answered === 0 && unanswered > 0 }
}

/** Reads the load of a node's detection, learns its normal, and judges one stretch at a time. */
export class DetectionLoadWatch {
  /** By the number of active cameras, in this process only. */
  private readonly normal = new Map<number, Normal>()
  private last: readonly CameraLoad[] | null = null
  private ranAtLast = false
  private lastRunningAt: number | null = null
  private readable = true

  constructor(private readonly deps: DetectionLoadWatchDeps) {}

  /** What was read last is not compared with what comes next. */
  forget(): void {
    this.last = null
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
    const stretch = cameras === null || this.last === null ? null : stretchOf(this.last, cameras)
    if (cameras !== null) this.last = cameras
    const judgement = stretch === null ? null : this.judge(stretch, running, at)
    const noNormal = stretch !== null && judgement === null && stretch.ms.size > 0
    return { judgement, noNormal, running, ranThroughout, at }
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
  private judge(stretch: Stretch, running: number, now: number): LoadJudgement | null {
    const { cameras, ms, frames, silent } = stretch
    if (this.lastRunningAt === null || now - this.lastRunningAt >= DETECTION_QUIET_MS)
      this.learn(stretch)
    const normal = this.normal.get(cameras)

    let nowMs = 0
    let normalMs = 0
    for (const [deviceId, time] of ms) {
      const usual = normal?.ms.get(deviceId)
      if (usual === undefined) continue
      nowMs += time
      normalMs += usual
    }
    const factor = normalMs > 0 ? nowMs / normalMs : null
    let all = 0
    let lost = 0
    let normallyLost = 0
    for (const [deviceId, camera] of frames) {
      const usual = normal?.lost.get(deviceId)
      if (usual === undefined) continue
      all += camera.all
      lost += camera.lost
      normallyLost += usual * camera.all
    }
    const moreLost = all > 0 ? (lost - normallyLost) / all : null
    const detail = {
      ...{ cameras, timesNormal: hundredths(factor) },
      lost: hundredths(all > 0 ? lost / all : null),
      normallyLost: hundredths(all > 0 ? normallyLost / all : null),
    }
    if ((factor !== null && factor > SLOW_FACTOR) || (moreLost !== null && moreLost > SLOW_LOST))
      return { verdict: 'slow', detail }
    if (silent && moreLost === null && running > 0) return { verdict: 'silent', detail }
    if (cameras === 0) return { verdict: 'calm', detail }
    // Frames that are not lost can still be slow: without a time, nobody can say that it is over.
    if (factor === null) return null
    const calm = factor <= CALM_FACTOR && (moreLost ?? 0) <= CALM_LOST
    return { verdict: calm ? 'calm' : 'between', detail }
  }

  private learn({ cameras, ms, frames }: Stretch): void {
    const before = this.normal.get(cameras)
    const times = new Map(before?.ms)
    for (const [deviceId, time] of ms) times.set(deviceId, learnt(times.get(deviceId), time))
    const losses = new Map(before?.lost)
    for (const [deviceId, { all, lost }] of frames)
      losses.set(deviceId, learnt(losses.get(deviceId), lost / all))
    this.normal.set(cameras, { ms: times, lost: losses })
  }
}
