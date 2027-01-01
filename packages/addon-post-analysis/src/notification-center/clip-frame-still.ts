/**
 * A frame of the CLIP as the still of a camera event whose own frame is no longer held
 * (planning#1809).
 *
 * ## Why
 *
 * The stored still of a live track is captured from the frame the detection ran on. A node that
 * is seconds behind (a hub still starting its add-ons) recycles that frame before the capture
 * reads it, so no stored frame of the moment ever lands: the still wait spent its bound and the
 * first push left with no picture. Where the camera keeps a clip for its rules, the clip of the
 * same moment existed all along.
 *
 * ## How
 *
 * While the still wait is polling, and only once {@link NC_CLIP_FRAME_AFTER_MS} have gone by with
 * nothing landed, ONE frame is cut from the clip at the trigger instant (`getPastStill`, D691).
 * The stored frame keeps precedence: it is what the event itself shows. When the wait ends without
 * it, a cut that has ANSWERED is drawn as the row's picture and ships with the first push.
 *
 * ## Never later than before
 *
 * The cut only uses time the wait spends anyway. A cut that has not answered when the wait ends
 * is not waited for, and a wait that ends before the cut would start (the capture ended with no
 * picture) starts none: the message leaves exactly when it left before this existed.
 *
 * ## One cut per camera and moment
 *
 * Every row of one moment (a rule per target, several rules on one camera) shares the same cut
 * ({@link NcClipFrameCuts}). A camera whose rules keep no clip is not asked at all.
 *
 * ## Never silent
 *
 * Every outcome has a name ({@link NcClipFrameOutcome}); the dispatcher writes it on the one line
 * that says which source the still came from, tagged with the camera.
 */

/** How long the still wait polls for the stored frame before it starts the cut. */
export const NC_CLIP_FRAME_AFTER_MS = 2_000

/** Cuts remembered, oldest dropped first. A moment is asked by its rows within seconds. */
const NC_CLIP_FRAME_CUTS_MAX = 64

/** A frame as the clip hands it over. */
export interface NcClipFrame {
  readonly base64: string
  readonly contentType: string
}

/** What the clip is asked: a frame of a camera at a past instant, or null when it holds none. */
export type NcClipFrameSource = (deviceId: number, atMs: number) => Promise<NcClipFrame | null>

/** Why the clip brought no frame. */
export type NcClipFrameMissReason =
  /** This node has nothing to cut from. */
  | 'no-clip-source'
  /** The camera's rules keep no clip: nothing was asked. */
  | 'no-clip-held'
  /** The wait ended before the cut would start. */
  | 'clip-not-started'
  /** The cut had not answered when the wait ended. */
  | 'clip-pending'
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

export interface NcClipFramePorts {
  readonly source: NcClipFrameSource
  readonly now: () => number
}

/** One cut. Never rejects; never cancelled: an answer nobody waits for is dropped. */
async function cutClipFrame(
  ports: NcClipFramePorts,
  deviceId: number,
  atMs: number,
): Promise<NcClipFrameOutcome> {
  const startedAt = ports.now()
  const took = (): number => Math.max(0, ports.now() - startedAt)
  try {
    const shot = await ports.source(deviceId, atMs)
    if (shot === null || shot.base64.length === 0) {
      return { ok: false, reason: 'clip-no-frame', tookMs: took() }
    }
    if (Buffer.from(shot.base64, 'base64').byteLength === 0) {
      return { ok: false, reason: 'clip-undecodable', tookMs: took() }
    }
    return { ok: true, base64: shot.base64, tookMs: took() }
  } catch (err) {
    return {
      ok: false,
      reason: 'clip-refused',
      tookMs: took(),
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/** The cuts of this process: one per camera and moment, shared by the rows that ask for it. */
export class NcClipFrameCuts {
  private readonly cuts = new Map<string, Promise<NcClipFrameOutcome>>()

  constructor(private readonly ports: NcClipFramePorts) {}

  /** The cut of `deviceId` at `atMs`: started by the first row that asks, joined by the others. */
  cutOf(deviceId: number, atMs: number): Promise<NcClipFrameOutcome> {
    const key = `${String(deviceId)}:${String(atMs)}`
    const running = this.cuts.get(key)
    if (running !== undefined) return running
    const cut = cutClipFrame(this.ports, deviceId, atMs)
    this.cuts.set(key, cut)
    while (this.cuts.size > NC_CLIP_FRAME_CUTS_MAX) {
      const oldest = this.cuts.keys().next()
      if (oldest.done === true) break
      this.cuts.delete(oldest.value)
    }
    return cut
  }
}
