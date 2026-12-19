/**
 * One ffmpeg turning a camera's restream into a low-rate stream of JPEGs on a
 * {@link JpegFramePlane}.
 *
 * Software decode, on purpose. The picture is a thumbnail-class JPEG at 1-5
 * frames per second off a low slot: a hardware context costs more to open than
 * the work it saves, and the retry ladder a hardware attempt needs would double
 * the code of the one thing here that must stay small. A caller that names the
 * main slot pays a CPU decode and is told so by the argv in the log.
 *
 * It resolves on the first WHOLE FRAME, never on the first byte — bytes that do
 * not split into JPEGs are a child that will never produce a picture — and a
 * child that dies after going live ends the plane, so a parked poller is told
 * instead of waiting on a producer that no longer exists.
 */
import type { FfmpegSpawnFn, SpawnedFfmpegProcess } from '@dominevo/types/node'
import type { IScopedLogger } from '@dominevo/types'
import { errMsg, formatConsumerUserAgent } from '@dominevo/types'

import { JpegFrameSplitter } from './jpeg-frame-splitter.js'
import type { JpegFramePlane } from './jpeg-frame-plane.js'

export interface JpegFrameChildDeps {
  readonly logger: IScopedLogger
  readonly ffmpegBinaryPath: string
  readonly spawnFn: FfmpegSpawnFn
  /** How long the child may produce no frame before it is declared dead. */
  readonly firstFrameTimeoutMs?: number
  /** The child exited, or its output stopped parsing, AFTER it went live. */
  readonly onChildExit?: (error: Error) => void
}

export interface JpegFrameChildArgs {
  readonly sourceId: string
  /** Every line about this child is grouped per camera, without exception. */
  readonly deviceId: number
  /** The restream the child reads. */
  readonly sourceUrl: string
  readonly width: number
  readonly fps: number
  readonly plane: JpegFramePlane
}

const DEFAULT_FIRST_FRAME_TIMEOUT_MS = 12_000
/** mjpeg quality: 2 is near-lossless, 31 the worst. 6 is a clean watch-sized picture. */
const MJPEG_QUALITY = '6'
/** Heartbeat cadence, in frames. */
const FRAME_LOG_EVERY = 300

/** The argv, exposed so a spec reads the contract instead of reconstructing it. */
export function buildJpegLiveArgs(args: {
  readonly sourceUrl: string
  readonly width: number
  readonly fps: number
}): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-rtsp_transport',
    'tcp',
    '-analyzeduration',
    '200000',
    '-probesize',
    '65536',
    // Before `-i`: the dial names itself, so the camera's client list shows the watch plane's one
    // shared encoder instead of an unnamed ffmpeg. Still no viewer: the sessions are (planning#1332).
    '-user_agent',
    formatConsumerUserAgent({ kind: 'jpeg-watch', label: 'shared encoder' }),
    '-i',
    args.sourceUrl,
    '-an',
    // `min(<w>,iw)` never upscales; `-2` keeps the height even and the aspect.
    '-vf',
    `fps=${String(args.fps)},scale='min(${String(args.width)},iw)':-2`,
    '-c:v',
    'mjpeg',
    '-q:v',
    MJPEG_QUALITY,
    '-f',
    'image2pipe',
    'pipe:1',
  ]
}

export class JpegFrameChild {
  private child: SpawnedFfmpegProcess | null = null
  private stopped = false
  private framesOut = 0

  constructor(
    private readonly deps: JpegFrameChildDeps,
    private readonly args: JpegFrameChildArgs,
  ) {}

  /** Spawn, and resolve once the first whole frame has been cut. */
  start(): Promise<void> {
    const argv = buildJpegLiveArgs(this.args)
    this.deps.logger.info('jpeg live child: spawning ffmpeg', {
      tags: { deviceId: this.args.deviceId },
      meta: {
        sourceId: this.args.sourceId,
        width: this.args.width,
        fps: this.args.fps,
        // Once, in full, so a child producing nothing can be diagnosed without
        // another round trip to the host. The url carries no credential: it is
        // the broker's own loopback restream.
        argv: argv.join(' '),
      },
    })
    return new Promise<void>((resolve, reject) => {
      const child = this.deps.spawnFn(this.deps.ffmpegBinaryPath, argv, {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = child
      const splitter = new JpegFrameSplitter()
      let settled = false
      const timeoutMs = this.deps.firstFrameTimeoutMs ?? DEFAULT_FIRST_FRAME_TIMEOUT_MS
      const settle = (fail?: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (fail) reject(fail)
        else resolve()
      }
      const timer = setTimeout(() => {
        // Stopped BEFORE the kill: the exit it causes is the start failing, not
        // a live child dying, and must not be reported as one.
        this.stopped = true
        settle(new Error(`jpeg live child: no frame within ${String(timeoutMs)}ms`))
        this.killChild()
      }, timeoutMs)
      timer.unref?.()

      child.stdout?.on('data', (chunk: Buffer) => {
        for (const frame of splitter.push(chunk)) {
          this.framesOut += 1
          this.args.plane.publish(frame)
          settle()
          if (this.framesOut % FRAME_LOG_EVERY === 0) {
            this.deps.logger.info('jpeg live child: frames still flowing', {
              tags: { deviceId: this.args.deviceId },
              meta: { sourceId: this.args.sourceId, framesOut: this.framesOut },
            })
          }
        }
        const fault = splitter.fault
        if (fault !== null) {
          const error = new Error(`jpeg live child: ${fault}`)
          this.deps.logger.error('jpeg live child: the ffmpeg output stopped parsing as JPEG', {
            tags: { deviceId: this.args.deviceId },
            meta: { sourceId: this.args.sourceId, framesOut: this.framesOut, reason: fault },
          })
          const wasLive = settled && !this.stopped
          // Stopped before the kill, so the exit it causes is not a second death.
          this.stopped = true
          this.killChild()
          if (!settled) settle(error)
          else if (wasLive) {
            this.args.plane.end('the jpeg child produced unsplittable output')
            this.deps.onChildExit?.(error)
          }
        }
      })

      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (line: string) => {
        this.deps.logger.debug('jpeg live child ffmpeg', {
          tags: { deviceId: this.args.deviceId },
          meta: { sourceId: this.args.sourceId, line: line.trim() },
        })
      })

      child.once('error', (err: Error) => {
        if (!settled) {
          settle(err)
          return
        }
        if (this.stopped) return
        this.args.plane.end('the jpeg child errored')
        this.deps.onChildExit?.(err)
      })

      child.once('exit', (code, signal) => {
        if (!settled) {
          settle(
            new Error(
              `jpeg live child: ffmpeg exited before any frame (code=${String(code)} signal=${String(signal)})`,
            ),
          )
          return
        }
        // A deliberate stop() is not a death.
        if (this.stopped) return
        const error = new Error(
          `jpeg live child: ffmpeg exited while live (code=${String(code)} signal=${String(signal)})`,
        )
        this.deps.logger.warn('jpeg live child: ffmpeg exited while live', {
          tags: { deviceId: this.args.deviceId },
          meta: {
            sourceId: this.args.sourceId,
            code,
            signal,
            framesOut: this.framesOut,
          },
        })
        this.args.plane.end('the jpeg child exited')
        this.deps.onChildExit?.(error)
      })
    })
  }

  /** Kill ffmpeg and end the plane. Idempotent. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.killChild()
    this.args.plane.end('the jpeg child stopped')
  }

  private killChild(): void {
    const child = this.child
    this.child = null
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch (err) {
        this.deps.logger.warn('jpeg live child: kill error', {
          tags: { deviceId: this.args.deviceId },
          meta: { sourceId: this.args.sourceId, error: errMsg(err) },
        })
      }
    }
  }
}
