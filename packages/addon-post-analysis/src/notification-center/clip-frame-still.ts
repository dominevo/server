/**
 * A frame of the CLIP as the still of a camera event whose own frame is no longer held
 * (planning#1809).
 *
 * ## Why
 *
 * The stored still of a live track is captured from the frame the detection ran on. A node that
 * is seconds behind (a hub still starting its add-ons) recycles that frame before the capture
 * reads it, so no stored frame of the moment ever lands: the still wait spent its bound and the
 * first push left with no picture. The clip of the same moment existed all along.
 *
 * ## How
 *
 * While the still wait is polling, and only once {@link NC_CLIP_FRAME_AFTER_MS} have gone by with
 * nothing landed, ONE frame is cut from the clip at the trigger instant (`getPastStill`, D691).
 * The stored frame keeps precedence: it is what the event itself shows. When the bound is spent
 * without it, the cut is waited for {@link NC_CLIP_FRAME_GRACE_MS} more at most, and its frame
 * ships with the first push. A later stored frame stays the last resort, as before.
 *
 * ## Never silent
 *
 * Every outcome has a name ({@link NcClipFrameOutcome}); the dispatcher writes it on the one line
 * that says which source the still came from, tagged with the camera.
 */

/** How long the still wait polls for the stored frame before it starts the cut. */
export const NC_CLIP_FRAME_AFTER_MS = 2_000

/** How long past the still bound a cut that is already running is waited for. */
export const NC_CLIP_FRAME_GRACE_MS = 500

/** What the clip is asked: a frame of a camera at a past instant, or null when it holds none. */
export type NcClipFrameSource = (
  deviceId: number,
  atMs: number,
) => Promise<{ readonly base64: string; readonly contentType: string } | null>

/** Why the clip brought no frame. */
export type NcClipFrameMissReason =
  | 'no-clip-source'
  | 'clip-timeout'
  | 'clip-no-frame'
  | 'clip-undecodable'
  | 'clip-refused'

export interface NcClipFrameHit {
  readonly ok: true
  readonly base64: string
  /** From the start of the cut to its answer. */
  readonly tookMs: number
}

export interface NcClipFrameMiss {
  readonly ok: false
  readonly reason: NcClipFrameMissReason
  readonly tookMs: number
  readonly error?: string
}

export type NcClipFrameOutcome = NcClipFrameHit | NcClipFrameMiss

/** One cut in flight. */
export interface NcClipFrameJob {
  /** The outcome, or `clip-timeout` when it has not answered by `untilMs`. Never rejects. */
  readonly within: (untilMs: number) => Promise<NcClipFrameOutcome>
}

export interface NcClipFramePorts {
  readonly source: NcClipFrameSource | undefined
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

/** The outcome of a node that has no clip to ask. */
function noSource(): NcClipFrameJob {
  const miss: NcClipFrameMiss = { ok: false, reason: 'no-clip-source', tookMs: 0 }
  return { within: () => Promise.resolve(miss) }
}

/**
 * Start ONE cut of `deviceId` at `atMs`. The cut is never cancelled: a frame that arrives after
 * its wait is dropped, and the wait itself is what bounds the message.
 */
export function startClipFrame(
  ports: NcClipFramePorts,
  deviceId: number,
  atMs: number,
): NcClipFrameJob {
  const source = ports.source
  if (source === undefined) return noSource()
  const startedAt = ports.now()
  const took = (): number => Math.max(0, ports.now() - startedAt)
  const cut: Promise<NcClipFrameOutcome> = Promise.resolve()
    .then(() => source(deviceId, atMs))
    .then(
      (shot): NcClipFrameOutcome => {
        if (shot === null || shot.base64.length === 0) {
          return { ok: false, reason: 'clip-no-frame', tookMs: took() }
        }
        if (Buffer.from(shot.base64, 'base64').byteLength === 0) {
          return { ok: false, reason: 'clip-undecodable', tookMs: took() }
        }
        return { ok: true, base64: shot.base64, tookMs: took() }
      },
      (err: unknown): NcClipFrameOutcome => ({
        ok: false,
        reason: 'clip-refused',
        tookMs: took(),
        error: err instanceof Error ? err.message : String(err),
      }),
    )
  return {
    within: (untilMs) => {
      const left = Math.max(0, untilMs - ports.now())
      const late = ports
        .sleep(left)
        .then((): NcClipFrameOutcome => ({ ok: false, reason: 'clip-timeout', tookMs: took() }))
      return Promise.race([cut, late])
    },
  }
}
