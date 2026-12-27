/**
 * The picture of a review, at the width the reader draws (planning#1634): `?w=<px>` on
 * `review/<dlv>/frame`. The stored frame is the camera's own, megabytes on a 4K camera; a watch on
 * a slow link never finishes it.
 *
 * `w` reads as it does on the artifacts plane (`artifact-resize.ts` in the system package), which
 * the same apps ask: a whole number, snapped UP to a fixed list, never enlarging. The boxes of a
 * review are fractions of the picture, so they fit any size.
 */
import type { ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import sharp from 'sharp'
import { downscaleFullFrameJpeg } from '../shared/frame/downscale-full-frame.js'
import type { ReviewSetRow } from './review-set.js'

/** The widths a picture is answered at: an ask snaps up to the next one, past the last it is the last. */
export const REVIEW_FRAME_WIDTHS: readonly number[] = [
  64, 96, 128, 160, 192, 256, 320, 480, 640, 960, 1280,
]
const REVIEW_FRAME_MAX_WIDTH = 1280
/** The tallest JPEG there is: the width alone decides the size. */
const JPEG_MAX_SIDE = 65_535
/** Handed to the socket at a time; the next piece waits until it is taken (D447). */
const CHUNK_BYTES = 64 * 1024
/** A reader that takes nothing for this long is cut (D447). */
export const REVIEW_FRAME_STALL_MS = 60_000

export type ReviewFrameWidth =
  | { readonly kind: 'absent' }
  | { readonly kind: 'width'; readonly px: number }
  | { readonly kind: 'invalid' }

export function reviewFrameWidthOf(url: string | undefined): ReviewFrameWidth {
  const values = new URLSearchParams((url ?? '').split('?')[1] ?? '').getAll('w')
  const [raw] = values
  if (raw === undefined) return { kind: 'absent' }
  if (values.length > 1 || !/^[0-9]{1,6}$/.test(raw) || Number(raw) === 0) {
    return { kind: 'invalid' }
  }
  const px = Number(raw)
  return {
    kind: 'width',
    px: REVIEW_FRAME_WIDTHS.find((rung) => rung >= px) ?? REVIEW_FRAME_MAX_WIDTH,
  }
}

interface SizedFrame {
  readonly bytes: Buffer
  readonly width: number | null
  readonly sourceWidth: number | null
}

/** The stored frame at `width`, or as it is when it is no wider. */
async function frameAtWidth(stored: Buffer, width: number): Promise<SizedFrame> {
  const { width: sourceWidth } = await sharp(stored).metadata()
  if (sourceWidth <= width) return { bytes: stored, width: sourceWidth, sourceWidth }
  return { bytes: await downscaleFullFrameJpeg(stored, width, JPEG_MAX_SIDE), width, sourceWidth }
}

type SendOutcome = 'sent' | 'reader-gone' | 'stalled'

/** Resolves when `event` fires, the reader leaves, or nothing happens for `stallMs`. */
function settle(
  res: ServerResponse,
  event: 'drain' | 'finish',
  stallMs: number,
): Promise<SendOutcome> {
  return new Promise((resolve) => {
    const done = (outcome: SendOutcome): void => {
      clearTimeout(timer)
      res.off(event, onEvent)
      res.off('close', onClose)
      resolve(outcome)
    }
    const onEvent = (): void => done('sent')
    const onClose = (): void => done('reader-gone')
    const timer = setTimeout(() => done('stalled'), stallMs)
    res.once(event, onEvent)
    res.once('close', onClose)
    if (res.destroyed) onClose()
  })
}

async function sendBytes(
  res: ServerResponse,
  bytes: Buffer,
  stallMs: number,
): Promise<{ readonly outcome: SendOutcome; readonly taken: number }> {
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) {
    if (res.write(bytes.subarray(at, at + CHUNK_BYTES))) continue
    const outcome = await settle(res, 'drain', stallMs)
    if (outcome !== 'sent') return { outcome, taken: at }
  }
  const finished = settle(res, 'finish', stallMs)
  res.end()
  return { outcome: await finished, taken: bytes.length }
}

export interface ReviewFrameSend {
  readonly row: ReviewSetRow
  /** The stored frame, whole. */
  readonly stored: Buffer
  /** The width asked for, already on the list; undefined = the stored bytes. */
  readonly width: number | undefined
  readonly userId: string
  readonly cameraId: number
  readonly logger: IScopedLogger
  readonly stallMs?: number
}

/** Answer the picture and log the one line that says what went out, or why it did not. */
export async function sendReviewFrame(res: ServerResponse, send: ReviewFrameSend): Promise<void> {
  const startedAt = performance.now()
  const { row, stored, logger } = send
  const tags = { deviceId: send.cameraId }
  let frame: SizedFrame = { bytes: stored, width: row.width, sourceWidth: row.width }
  if (send.width !== undefined) {
    try {
      frame = await frameAtWidth(stored, send.width)
    } catch (err: unknown) {
      logger.warn('review frame resize failed, the original is served', {
        tags,
        meta: { setId: row.id, width: send.width, error: String(err) },
      })
    }
  }
  res.writeHead(200, {
    'content-type': 'image/jpeg',
    'content-length': String(frame.bytes.length),
    'cache-control': 'private, no-store',
  })
  const { outcome, taken } = await sendBytes(
    res,
    frame.bytes,
    send.stallMs ?? REVIEW_FRAME_STALL_MS,
  )
  const meta = {
    userId: send.userId,
    bytes: frame.bytes.length,
    width: frame.width,
    sourceBytes: stored.length,
    sourceWidth: frame.sourceWidth,
    durationMs: Math.round(performance.now() - startedAt),
  }
  if (outcome === 'sent') return logger.info('review frame sent', { tags, meta })
  if (outcome === 'stalled') res.destroy()
  logger.warn('review frame not delivered', {
    tags,
    meta: { ...meta, reason: outcome, takenBytes: taken },
  })
}
