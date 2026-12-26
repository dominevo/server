/**
 * Conversions give way to the cameras. While films are converted, the detection of this node is
 * compared with what it was without them; when it stays slow, no new conversion starts, and when that
 * is not enough the newest one is stopped (D1282).
 *
 * Every camera is compared with ITSELF: they run different models on different devices, so the mean of
 * the node moves when another camera wakes up, with nothing being slow.
 */
import { errMsg, type IScopedLogger } from '@dominevo/types'

/**
 * A camera reports the mean of its last hundred inferences: three readings this far apart are half a
 * minute, enough for most of that mean to be new.
 */
export const READ_EVERY_MS = 10_000
/** This many readings in a row change something, in either direction. */
export const IN_A_ROW = 3
/** Slow: this many times the normal inference time, or more frames than this waiting. */
export const SLOW_FACTOR = 1.5
export const SLOW_QUEUE = 5
/** Normal again: well under what counts as slow, or it would swing between the two. */
export const CALM_FACTOR = 1.2
export const CALM_QUEUE = 2
/** Without a conversion for this long, what the cameras report is their normal. */
export const QUIET_MS = 60_000
/** A hold is not kept on an answer older than this: the node may run no detection any more. */
export const BLIND_MS = 5 * 60_000
const READ_TIMEOUT_MS = 5_000

export interface CameraLoad {
  readonly deviceId: number
  /** Whether it is running detection now: the numbers of the others are old. */
  readonly active: boolean
  readonly inferenceMs: number
  readonly queueDepth: number
}

export interface DetectionGuardDeps {
  /** The cameras whose detection runs on this node; it throws when that cannot be read. */
  readonly read: () => Promise<readonly CameraLoad[]>
  /** How many conversions run now. */
  readonly running: () => number
  /** End the newest conversion, with the numbers that ask for it. */
  readonly stopNewest: (detail: Readonly<Record<string, unknown>>) => void
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeoutMs?: number
}

interface Judgement {
  readonly verdict: 'slow' | 'calm' | 'between'
  readonly detail: Readonly<Record<string, unknown>>
}

const tenths = (value: number): number => Math.round(value * 10) / 10

export class DetectionGuard {
  /** The normal inference time of each camera, in this process only. */
  private readonly normalMs = new Map<number, number>()
  private timer: NodeJS.Timeout | null = null
  private reading = false
  private held = false
  private slow = 0
  private calm = 0
  private lastRunningAt: number | null = null
  private lastReadAt: number | null = null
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
    this.reading = true
    try {
      if (this.deps.running() > 0) this.lastRunningAt = this.deps.now()
      const cameras = await this.read()
      const now = this.deps.now()
      const running = this.deps.running()
      if (running > 0) this.lastRunningAt = now
      if (cameras === null) return this.blind(now)
      this.lastReadAt = now
      this.follow(this.judge(cameras, now), running)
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

  private blind(now: number): void {
    if (this.held && now - (this.lastReadAt ?? now) >= BLIND_MS)
      this.release({ why: 'the detection has not answered for minutes' })
  }

  private judge(cameras: readonly CameraLoad[], now: number): Judgement {
    const active = cameras.filter((camera) => camera.active)
    const quiet = this.lastRunningAt === null || now - this.lastRunningAt >= QUIET_MS
    if (quiet)
      // 0 is a camera that has inferred nothing yet, never a fast one.
      for (const { deviceId, active: isActive, inferenceMs } of cameras)
        if (inferenceMs > 0 && (isActive || !this.normalMs.has(deviceId)))
          this.normalMs.set(deviceId, inferenceMs)

    let nowMs = 0
    let normalMs = 0
    for (const { deviceId, inferenceMs } of active) {
      const normal = this.normalMs.get(deviceId)
      if (normal === undefined || inferenceMs <= 0) continue
      nowMs += inferenceMs
      normalMs += normal
    }
    const factor = normalMs > 0 ? nowMs / normalMs : null
    const queue = cameras.reduce((sum, camera) => sum + camera.queueDepth, 0)
    const detail = {
      cameras: active.length,
      timesNormal: factor === null ? null : tenths(factor),
      queue,
    }
    if ((factor !== null && factor > SLOW_FACTOR) || queue > SLOW_QUEUE)
      return { verdict: 'slow', detail }
    // With no conversion about, a queue under the limit is this node's own normal.
    const queueIsCalm = queue <= (quiet ? SLOW_QUEUE : CALM_QUEUE)
    const timeIsCalm = factor === null ? quiet || active.length === 0 : factor <= CALM_FACTOR
    return { verdict: queueIsCalm && timeIsCalm ? 'calm' : 'between', detail }
  }

  private follow({ verdict, detail }: Judgement, running: number): void {
    // What is slow with no conversion running is not slow because of one.
    this.slow = verdict === 'slow' && running > 0 ? this.slow + 1 : 0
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
