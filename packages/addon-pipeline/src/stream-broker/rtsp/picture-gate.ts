/**
 * What one RTSP client is sent when its socket is behind: whole pictures, or
 * nothing until the next picture a decoder can start from (D1245).
 *
 * The old rule dropped from the CURRENT packet, so a slow client got the first
 * part of a picture and never the rest. The rules here:
 *
 *  1. A cut is DECIDED only where a picture starts. A picture already begun is
 *     finished, even over `MAX_WRITE_BUFFER`.
 *  2. That overrun is bounded by {@link MAX_PICTURE_BACKLOG}. At the bound the
 *     picture IS cut: the hub's memory comes before one client's picture. The
 *     cut is counted apart (`picturesCutInside`) and never closes the client.
 *  3. While cut, parameter sets and SEI are held, not sent, until the slice they
 *     belong to says what the picture is. A random access picture goes out WITH
 *     them; any other picture is dropped with them.
 *  4. After resuming on an H.265 CRA or BLA, the leading pictures that refer to
 *     what was dropped (RASL) are skipped: a decoder that is already running
 *     cannot know their references never came.
 *
 *  5. Some streams show no random access picture for minutes, or ever. A cut
 *     client is not left without video for that: past a bound counted in
 *     pictures it resumes at parameter sets, and past a longer one at any
 *     picture ({@link PICTURES_BEFORE_PARAMETER_SET_RESUME}). Counted apart
 *     (`resumedWithoutKeyframe`), because it decodes with references missing.
 *
 * A client that keeps up is written packet by packet, with nothing held.
 */
import {
  OpaqueBoundaryTracker,
  type PacketRole,
  PictureBoundaryTracker,
  type PictureCodec,
} from './rtp-picture-boundary.js'
import { MAX_MISSED_KEYFRAMES, MAX_WRITE_BUFFER, type RtpPacket } from './rtsp-types.js'

/**
 * The most a socket may be behind while a picture is being finished. Four times
 * the drop threshold: the largest 4K keyframe seen on this kind of camera is
 * around 2-3 MiB, so a picture that begins just under the threshold still fits.
 */
export const MAX_PICTURE_BACKLOG = 4 * MAX_WRITE_BUFFER

/**
 * Pictures without a random access one before a cut client may resume at a
 * picture that only has parameter sets: 4 s at 25 fps. A stream that sends them
 * with its keyframes, however far apart, never gets here.
 */
export const PICTURES_BEFORE_PARAMETER_SET_RESUME = 100

/** The same, before it may resume at any picture: longer than any usual keyframe interval. */
export const PICTURES_BEFORE_BLIND_RESUME = 600

/** Parameter sets and SEI held for one picture. Real ones are a few hundred bytes. */
export const MAX_HELD_PREFIX_BYTES = 256 * 1024

export type GateDropReason =
  /** The cut itself, at the start of a picture. */
  | 'dropped-backlog'
  /** The cut inside a picture, at {@link MAX_PICTURE_BACKLOG}. */
  | 'dropped-mid-picture'
  /** Waiting for a picture a decoder can start from. */
  | 'dropped-latched'
  /** Over the threshold at too many random access pictures in a row: the peer is gone. */
  | 'closed-backlog'

export type GateDecision =
  /** Write `before`, the packets held for this picture, and then the offered one. */
  | { readonly kind: 'send'; readonly before: readonly RtpPacket[] }
  /** Kept until the picture it belongs to is known. */
  | { readonly kind: 'held' }
  | { readonly kind: 'drop'; readonly reason: GateDropReason }

export interface GateInput {
  readonly packet: RtpPacket
  /** Bytes the socket has taken and not flushed. */
  readonly backlogBytes: number
  /** A packet of the join burst, which starts at a keyframe by construction. */
  readonly prime: boolean
  /** The caller's own keyframe flag; read only when the codec is unknown. */
  readonly keyframeStart: boolean
}

/** What a client lost since the last time this was taken. */
export interface GateDropStats {
  readonly packets: number
  readonly bytes: number
  /** Times the client was cut. */
  readonly cuts: number
  /** Pictures finished over the threshold: each would have been cut inside before. */
  readonly picturesFinishedOverBacklog: number
  /** Pictures that WERE cut inside, at {@link MAX_PICTURE_BACKLOG}. */
  readonly picturesCutInside: number
  /** Restarts on a picture that is not a random access one, for want of any. */
  readonly resumedWithoutKeyframe: number
}

type UnitState =
  /** The picture in progress goes out. */
  | 'sending'
  /** Its slices are not known yet; what came so far is held. */
  | 'waiting'
  | 'dropping'

/** One object for every packet of a client that keeps up. */
const SEND: GateDecision = { kind: 'send', before: [] }

const NO_DROPS: GateDropStats = {
  packets: 0,
  bytes: 0,
  cuts: 0,
  picturesFinishedOverBacklog: 0,
  picturesCutInside: 0,
  resumedWithoutKeyframe: 0,
}

export class PictureGate {
  private readonly tracker: PictureBoundaryTracker | OpaqueBoundaryTracker
  private unit: UnitState = 'sending'
  /** Cut, and waiting for a random access picture. */
  private latched = false
  /** Resumed on a picture that leading pictures may follow; those are skipped. */
  private skippingLeading = false
  private held: readonly RtpPacket[] = []
  private heldBytes = 0
  /** Part of this picture's prefix did not fit the hold: it cannot be a resume point. */
  private prefixIncomplete = false
  private overrunCounted = false
  private missedKeyframes = 0
  /** Pictures since the last random access one, sent or dropped. */
  private picturesSinceRandomAccess = 0
  private stats: GateDropStats = NO_DROPS

  constructor(codec: PictureCodec | null) {
    this.tracker = codec === null ? new OpaqueBoundaryTracker() : new PictureBoundaryTracker(codec)
  }

  offer(input: GateInput): GateDecision {
    const role = this.tracker.classify(input.packet.data, input.packet.marker, input.keyframeStart)
    if (input.prime && this.latched) this.restart()
    if (role.startsPicture) {
      this.picturesSinceRandomAccess = role.randomAccess ? 0 : this.picturesSinceRandomAccess + 1
    }
    const cutNow = role.startsUnit && this.openUnit(input.backlogBytes)
    switch (this.unit) {
      case 'sending':
        return this.continuePicture(input, role)
      case 'dropping':
        return this.drop(input.packet, 'dropped-latched')
      case 'waiting':
        return role.startsPicture
          ? this.judgePicture(input, role, cutNow)
          : this.hold(input.packet, cutNow)
    }
  }

  /** The drops since the last call; the count starts again. */
  takeDropStats(): GateDropStats {
    const taken = this.stats
    this.stats = NO_DROPS
    return taken
  }

  /** A join burst starts clean, whatever was cut before it. */
  private restart(): void {
    this.latched = false
    this.skippingLeading = false
    this.unit = 'sending'
    this.discardHeld()
  }

  /** Decide what happens to a new picture. Returns whether the client was cut HERE. */
  private openUnit(backlogBytes: number): boolean {
    const cut = !this.latched && backlogBytes > MAX_WRITE_BUFFER
    if (cut) {
      this.latched = true
      this.skippingLeading = false
      this.stats = { ...this.stats, cuts: this.stats.cuts + 1 }
    }
    this.discardHeld()
    this.prefixIncomplete = false
    this.overrunCounted = false
    this.unit = this.latched || this.skippingLeading ? 'waiting' : 'sending'
    return cut
  }

  private continuePicture(input: GateInput, role: PacketRole): GateDecision {
    if (!role.startsUnit && input.backlogBytes > MAX_PICTURE_BACKLOG) {
      this.latched = true
      this.unit = 'dropping'
      this.stats = {
        ...this.stats,
        cuts: this.stats.cuts + 1,
        picturesCutInside: this.stats.picturesCutInside + 1,
      }
      return this.drop(input.packet, 'dropped-mid-picture')
    }
    if (input.backlogBytes > MAX_WRITE_BUFFER) {
      if (!this.overrunCounted) {
        this.overrunCounted = true
        this.stats = {
          ...this.stats,
          picturesFinishedOverBacklog: this.stats.picturesFinishedOverBacklog + 1,
        }
      }
    } else {
      // Proof of life: the budget is CONSECUTIVE misses.
      this.missedKeyframes = 0
    }
    return SEND
  }

  /** The first slice arrived, so the held prefix has an owner. */
  private judgePicture(input: GateInput, role: PacketRole, cutNow: boolean): GateDecision {
    if (!this.latched) {
      if (role.skippedLeading) return this.dropPicture(input.packet, 'dropped-latched')
      if (!role.leading) this.skippingLeading = false
      return this.sendPicture()
    }
    const withoutKeyframe = !role.randomAccess && this.mayResumeWithoutKeyframe(role)
    const resumePoint = role.randomAccess || withoutKeyframe
    if (resumePoint && input.backlogBytes > MAX_WRITE_BUFFER) {
      // The next chance on such a stream is a whole bound away, as a keyframe would be.
      this.picturesSinceRandomAccess = 0
      return this.dropPicture(
        input.packet,
        !input.prime && this.missKeyframe() ? 'closed-backlog' : 'dropped-backlog',
      )
    }
    if (!resumePoint || this.prefixIncomplete) {
      return this.dropPicture(input.packet, cutNow ? 'dropped-backlog' : 'dropped-latched')
    }
    this.latched = false
    this.skippingLeading = role.leadingMayFollow
    this.missedKeyframes = 0
    if (withoutKeyframe) {
      this.stats = {
        ...this.stats,
        resumedWithoutKeyframe: this.stats.resumedWithoutKeyframe + 1,
      }
    }
    return this.sendPicture()
  }

  private mayResumeWithoutKeyframe(role: PacketRole): boolean {
    const waited = this.picturesSinceRandomAccess
    if (role.skippedLeading) return false
    if (role.afterParameterSets && waited >= PICTURES_BEFORE_PARAMETER_SET_RESUME) return true
    return waited >= PICTURES_BEFORE_BLIND_RESUME
  }

  /** Still behind at a random access picture. True when that says the peer is gone. */
  private missKeyframe(): boolean {
    this.missedKeyframes += 1
    return this.missedKeyframes >= MAX_MISSED_KEYFRAMES
  }

  private sendPicture(): GateDecision {
    const before = this.held
    this.held = []
    this.heldBytes = 0
    this.unit = 'sending'
    return { kind: 'send', before }
  }

  private dropPicture(packet: RtpPacket, reason: GateDropReason): GateDecision {
    this.discardHeld()
    this.unit = 'dropping'
    return this.drop(packet, reason)
  }

  /** Copied: the packet is a view of the broker's slab, which is recycled under it. */
  private hold(packet: RtpPacket, cutNow: boolean): GateDecision {
    if (this.heldBytes + packet.data.length > MAX_HELD_PREFIX_BYTES) {
      this.prefixIncomplete = true
      return this.drop(packet, 'dropped-latched')
    }
    this.held = [...this.held, { data: Buffer.from(packet.data), marker: packet.marker }]
    this.heldBytes += packet.data.length
    return cutNow ? { kind: 'drop', reason: 'dropped-backlog' } : { kind: 'held' }
  }

  private drop(packet: RtpPacket, reason: GateDropReason): GateDecision {
    this.countDropped(1, packet.data.length)
    return { kind: 'drop', reason }
  }

  private discardHeld(): void {
    if (this.held.length === 0) return
    this.countDropped(this.held.length, this.heldBytes)
    this.held = []
    this.heldBytes = 0
  }

  private countDropped(packets: number, bytes: number): void {
    this.stats = {
      ...this.stats,
      packets: this.stats.packets + packets,
      bytes: this.stats.bytes + bytes,
    }
  }
}
