/**
 * Conversions give way to the cameras. While films are converted, the detection of this node is
 * compared with what it was without them; when it stays slow, no new conversion starts, and when that
 * is not enough the newest one is stopped (D1282).
 *
 * A camera is compared with ITSELF, with as many cameras active: they run different models, and they
 * wait for each other in the engine, so another camera that wakes up makes all of them slower with no
 * film to blame.
 *
 * The runner counts from the start of each camera. What is judged is the difference between two
 * readings, so an inference counts once and an old one never.
 */
import { errMsg, type IScopedLogger } from '@dominevo/types'

export const READ_EVERY_MS = 10_000
/** This many readings in a row change something, in either direction. */
export const IN_A_ROW = 3
/** Readings further apart than this are not in a row. */
export const ROW_GAP_MS = 60_000
/** Slow: this many times the normal inference time. */
export const SLOW_FACTOR = 1.5
/** Slow: this much more of the frames got no detection than normally does. */
export const SLOW_LOST = 0.2
/** Normal again: well under what counts as slow, or it would swing between the two. */
export const CALM_FACTOR = 1.2
export const CALM_LOST = 0.1
/** Fewer inferences of a camera, or fewer frames of the node, between two readings say nothing. */
export const FEWEST_ANSWERS = 3
export const FEWEST_FRAMES = 5
/** Without a conversion for this long, what the cameras report is their normal. */
export const QUIET_MS = 60_000
/** A hold is not kept on a judgement older than this: the node may run no detection any more. */
export const BLIND_MS = 5 * 60_000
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
  /** Asked of the engine, and never answered. */
  readonly unanswered: number
  /** Never asked, or refused by the engine because it was full. */
  readonly dropped: number
}

export interface DetectionGuardDeps {
  /** The cameras whose detection runs on this node; it throws when that cannot be read. */
  readonly read: () => Promise<readonly CameraLoad[]>
  /** How many conversions run now. */
  readonly running: () => number
  /** Whether a conversion may start at all. */
  readonly enabled: () => boolean
  /** End the newest conversion, with the numbers that ask for it. */
  readonly stopNewest: (detail: Readonly<Record<string, unknown>>) => void
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeoutMs?: number
}

/** What happened between two readings with the same cameras active. */
interface Stretch {
  readonly cameras: number
  /** The mean inference time of each camera that had enough of them. */
  readonly ms: ReadonlyMap<number, number>
  /** The part of the frames that got no detection; `null`: too few frames to say. */
  readonly lost: number | null
  /** The engine was asked, and answered nothing at all. */
  readonly silent: boolean
}

/** What is normal with a given number of active cameras. */
interface Normal {
  readonly ms: ReadonlyMap<number, number>
  readonly lost: number | null
}

interface Judgement {
  readonly verdict: 'slow' | 'calm' | 'between'
  readonly detail: Readonly<Record<string, unknown>>
}

interface Conversions {
  readonly running: number
  /** One ran at both ends of the stretch: what it did to the cameras is in there. */
  readonly ranThroughout: boolean
}

const hundredths = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 100) / 100
const learnt = (before: number | null | undefined, value: number): number =>
  before === undefined || before === null ? value : before + (value - before) * LEARN

/** `null`: other cameras were active, or a counter began again; the two cannot be compared. */
function stretchOf(from: readonly CameraLoad[], to: readonly CameraLoad[]): Stretch | null {
  const before = new Map(from.filter((camera) => camera.active).map((c) => [c.deviceId, c]))
  const active = to.filter((camera) => camera.active)
  if (active.length !== before.size) return null
  const ms = new Map<number, number>()
  let answered = 0
  let unanswered = 0
  let dropped = 0
  for (const camera of active) {
    const old = before.get(camera.deviceId)
    if (old === undefined) return null
    const more = {
      answered: camera.answered - old.answered,
      answeredMs: camera.answeredMs - old.answeredMs,
      unanswered: camera.unanswered - old.unanswered,
      dropped: camera.dropped - old.dropped,
    }
    if (Object.values(more).some((value) => value < 0)) return null
    if (more.answered >= FEWEST_ANSWERS) ms.set(camera.deviceId, more.answeredMs / more.answered)
    answered += more.answered
    unanswered += more.unanswered
    dropped += more.dropped
  }
  const frames = answered + unanswered + dropped
  return {
    cameras: active.length,
    ms,
    lost: frames >= FEWEST_FRAMES ? (unanswered + dropped) / frames : null,
    silent: answered === 0 && unanswered > 0,
  }
}

export class DetectionGuard {
  /** By the number of active cameras, in this process only. */
  private readonly normal = new Map<number, Normal>()
  private last: readonly CameraLoad[] | null = null
  private timer: NodeJS.Timeout | null = null
  private reading = false
  private ranAtLast = false
  private held = false
  private slow = 0
  private calm = 0
  private lastRunningAt: number | null = null
  private lastJudgedAt: number | null = null
  private readable = true

  constructor(private readonly deps: DetectionGuardDeps) {}

  /** Whether new conversions must wait. */
  get holding(): boolean {
    return this.held
  }

  start(): void {
    this.timer = setInterval(() => void this.look(), READ_EVERY_MS)
    this.timer.unref()
    void this.look()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One reading, and what follows from it. */
  async look(): Promise<void> {
    if (this.reading) return
    if (!this.deps.enabled() && this.deps.running() === 0) {
      // Nothing can start: nothing to protect from, and nothing to learn for.
      this.last = null
      if (this.held) this.release({ why: 'conversion is switched off' })
      return
    }
    this.reading = true
    try {
      if (this.deps.running() > 0) this.lastRunningAt = this.deps.now()
      const cameras = await this.read()
      const now = this.deps.now()
      const running = this.deps.running()
      if (running > 0) this.lastRunningAt = now
      // What is slow with no conversion running is not slow because of one.
      else this.slow = 0
      const ranThroughout = this.ranAtLast && running > 0
      this.ranAtLast = running > 0
      const stretch = cameras === null || this.last === null ? null : stretchOf(this.last, cameras)
      if (cameras !== null) this.last = cameras
      const judgement = stretch === null ? null : this.judge(stretch, now)
      if (judgement !== null) this.follow(judgement, { running, ranThroughout }, now)
      else if (this.held && now - (this.lastJudgedAt ?? now) >= BLIND_MS)
        this.release({ why: 'nothing about the detection could be judged for minutes' })
    } finally {
      this.reading = false
    }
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
        this.deps.logger.info(
          'the load of the detection cannot be read: conversions go unguarded',
          {
            meta: { error: errMsg(error), holding: this.held },
          },
        )
      this.readable = false
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /** `null`: nothing to compare with, so it says neither slow nor calm. */
  private judge(stretch: Stretch, now: number): Judgement | null {
    const { cameras, ms, lost, silent } = stretch
    if (this.lastRunningAt === null || now - this.lastRunningAt >= QUIET_MS) this.learn(stretch)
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
    const usualLost = normal?.lost ?? null
    const moreLost = lost === null || usualLost === null ? null : lost - usualLost
    const detail = {
      ...{ cameras, timesNormal: hundredths(factor) },
      ...{ lost: hundredths(lost), normallyLost: hundredths(usualLost) },
    }
    if (
      (factor !== null && factor > SLOW_FACTOR) ||
      (moreLost !== null && moreLost > SLOW_LOST) ||
      (silent && usualLost === null)
    )
      return { verdict: 'slow', detail }
    if (cameras === 0) return { verdict: 'calm', detail }
    if (factor === null && moreLost === null) return null
    const calm = (factor ?? 0) <= CALM_FACTOR && (moreLost ?? 0) <= CALM_LOST
    return { verdict: calm ? 'calm' : 'between', detail }
  }

  private learn({ cameras, ms, lost }: Stretch): void {
    const before = this.normal.get(cameras)
    const times = new Map(before?.ms)
    for (const [deviceId, time] of ms) times.set(deviceId, learnt(times.get(deviceId), time))
    this.normal.set(cameras, {
      ms: times,
      lost: lost === null ? (before?.lost ?? null) : learnt(before?.lost, lost),
    })
  }

  private follow(
    { verdict, detail }: Judgement,
    { running, ranThroughout }: Conversions,
    now: number,
  ): void {
    if (this.lastJudgedAt !== null && now - this.lastJudgedAt > ROW_GAP_MS) {
      this.slow = 0
      this.calm = 0
    }
    this.lastJudgedAt = now
    this.slow = verdict === 'slow' && ranThroughout ? this.slow + 1 : 0
    this.calm = verdict === 'calm' ? this.calm + 1 : 0
    if (this.slow >= IN_A_ROW) {
      this.slow = 0
      if (this.held) this.deps.stopNewest(detail)
      else {
        this.held = true
        this.deps.logger.warn('new conversions wait: detection is slower than normal', {
          meta: { ...detail, running },
        })
      }
    } else if (this.held && this.calm >= IN_A_ROW) this.release(detail)
  }

  private release(detail: Readonly<Record<string, unknown>>): void {
    this.held = false
    this.slow = 0
    this.calm = 0
    this.deps.logger.info('conversions may start again', { meta: detail })
  }
}
