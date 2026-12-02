import { execFile } from 'node:child_process'
import { resolve } from 'node:path'

/**
 * Where one image comes from. The arr hands out a cover path on its own origin; a library item
 * with a playable file and no cover gets a frame cut from that file.
 */
export type ImageSource =
  | { readonly kind: 'remote'; readonly url: string }
  | { readonly kind: 'arr'; readonly path: string; readonly sourceId: string }
  | { readonly kind: 'local'; readonly path: string }
  | {
      readonly kind: 'frame'
      readonly filePath: string
      readonly durationMs: number | null
    }

/** An absolute `https` URL, which is fetched with no credential; anything else is not one. */
export function isRemoteUrl(value: string): boolean {
  if (!value.startsWith('https://')) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** The swappable door: ffmpeg in production, a table in a spec. Resolves a JPEG. */
export type FrameGrabber = (filePath: string, durationMs: number | null) => Promise<Buffer>

const FRAME_AT_FRACTION = 0.15
const FRAME_FALLBACK_SECONDS = 10
const FRAME_WIDTH_PX = 480
const GRAB_TIMEOUT_MS = 30_000
const FRAME_MAX_BYTES = 4 * 1024 * 1024

/** The ffmpeg arguments for one still: seek before the input (fast), one frame, scaled, JPEG on stdout. */
export function frameGrabArgs(filePath: string, durationMs: number | null): string[] {
  const seconds =
    durationMs === null || durationMs <= 0
      ? FRAME_FALLBACK_SECONDS
      : Math.floor((durationMs * FRAME_AT_FRACTION) / 1000)
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-ss',
    String(seconds),
    '-i',
    `file:${resolve(filePath)}`,
    '-frames:v',
    '1',
    '-an',
    '-sn',
    '-vf',
    `scale=${FRAME_WIDTH_PX}:-2`,
    '-f',
    'image2pipe',
    '-c:v',
    'mjpeg',
    '-q:v',
    '4',
    'pipe:1',
  ]
}

function grabFailureReason(error: Error & { code?: unknown; killed?: boolean }): string {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'frame too large'
  return error.killed === true ? 'frame grab timed out' : error.message
}

/** The ffmpeg the probe uses, asked for one frame. A run with no picture is a failure. */
export function createFfmpegFrameGrabber(binaryPath: string): FrameGrabber {
  return (filePath, durationMs) =>
    new Promise((done, reject) => {
      execFile(
        binaryPath,
        frameGrabArgs(filePath, durationMs),
        {
          timeout: GRAB_TIMEOUT_MS,
          maxBuffer: FRAME_MAX_BYTES,
          encoding: 'buffer',
        },
        (error, stdout, stderr) => {
          if (error !== null) {
            reject(new Error(grabFailureReason(error)))
          } else if (stdout.length === 0) {
            reject(new Error(`no frame: ${stderr.toString('utf8').slice(0, 200)}`))
          } else done(stdout)
        },
      )
    })
}

/** The queue behind a limiter is full: the work is refused, not delayed. */
export class LimiterFullError extends Error {
  constructor() {
    super('queue full')
  }
}

/** At most `limit` runs of `task` at once, at most `maxWaiting` queued behind them; the rest are refused. */
export function createLimiter(
  limit: number,
  maxWaiting: number,
): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: Array<() => void> = []
  return async (task) => {
    if (running >= limit) {
      if (waiting.length >= maxWaiting) throw new LimiterFullError()
      await new Promise<void>((go) => waiting.push(go))
    }
    running += 1
    try {
      return await task()
    } finally {
      running -= 1
      waiting.shift()?.()
    }
  }
}
