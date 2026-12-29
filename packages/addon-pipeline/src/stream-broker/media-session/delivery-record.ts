import type { DeliveryWindow } from '../webrtc/delivery-meter.js'

/** A picture the camera made while the stream was live. */
export interface DuePicture {
  readonly at: number
  readonly bytes: number
  /** Where the connection stood when its last piece left; `null` while it waits, or was left out. */
  position: number | null
  /** `lost`: left out because the link was behind. `excused`: left out for another reason. */
  fate: 'going' | 'lost' | 'excused'
}

/** A picture that is not there by then is late: a queue grows in front of the page. */
const THERE_WITHIN_MS = 500
/** The longest window asked for, and the time a picture has to arrive. */
const KEPT_MS = 16_000 + THERE_WITHIN_MS
/** What a stream needs is read over this long, or over one GOP where that is longer. */
const NEEDS_OVER_MS = 4_000
const NEEDS_AT_LEAST_MS = 1_000

/**
 * What the camera made for one stream and how much of it arrived, by what the CONNECTION confirmed:
 * the page is not asked (D1316). The start of a run is not in it, only what was made since, and
 * neither is a picture that was left out while the link was on time: a page that is slow to confirm,
 * or hidden, says nothing about the link.
 *
 * Mutable on purpose, like the queues of this folder: a picture passes here at the rate of the video.
 */
export class DeliveryRecord {
  private pictures: DuePicture[] = []
  private since: number
  private keyframeAt: number | null = null
  private lastGopMs: number | null = null
  private dueCount = 0
  private lostCount = 0

  constructor(
    private readonly hasArrived: (position: number) => boolean,
    now: number,
  ) {
    this.since = now
  }

  /** Pictures made and pictures left out because the link was behind, since the stream began. */
  get totals(): { readonly due: number; readonly lost: number } {
    return { due: this.dueCount, lost: this.lostCount }
  }

  /** The time between the last two keyframes, `null` while two were not seen. */
  get gopMs(): number | null {
    return this.lastGopMs
  }

  /** Other pictures from here on. */
  begin(now: number): void {
    this.pictures = []
    this.since = now
    this.keyframeAt = null
    this.lastGopMs = null
  }

  due(bytes: number, keyframe: boolean, now: number): DuePicture {
    if (keyframe) {
      if (this.keyframeAt !== null) this.lastGopMs = now - this.keyframeAt
      this.keyframeAt = now
    }
    const picture: DuePicture = { at: now, bytes, position: null, fate: 'going' }
    this.dueCount += 1
    this.pictures.push(picture)
    const old = this.pictures.findIndex(({ at }) => now - at <= KEPT_MS)
    if (old > 0) this.pictures.splice(0, old)
    return picture
  }

  /** These are left out: the link was behind. */
  lost(pictures: readonly DuePicture[]): void {
    for (const picture of pictures) picture.fate = 'lost'
    this.lostCount += pictures.length
  }

  /** These are left out, and the link has no part in it. */
  excuse(pictures: readonly DuePicture[]): void {
    for (const picture of pictures) picture.fate = 'excused'
  }

  /** Something that was to be sent had its time, and is not at the other side. */
  isLinkBehind(now: number): boolean {
    return this.pictures.some(
      ({ at, position, fate }) =>
        fate === 'going' && now - at > THERE_WITHIN_MS && !this.isThere(position),
    )
  }

  private isThere(position: number | null): boolean {
    return position !== null && this.hasArrived(position)
  }

  /** Made against arrived, over the newest `windowMs` that had the time to arrive. */
  over(windowMs: number, now: number): DeliveryWindow | null {
    const until = now - THERE_WITHIN_MS
    const from = until - windowMs
    if (from < this.since) return null
    const made = this.pictures.filter(
      ({ at, fate }) => at >= from && at < until && fate !== 'excused',
    )
    const arrived = made.filter(({ position }) => this.isThere(position))
    return {
      receivedKbps: bitsOf(arrived) / windowMs,
      sentKbps: bitsOf(made) / windowMs,
      windowMs,
    }
  }

  /** What the pictures of the camera take, those left out included, `null` while too few were seen. */
  needsKbps(now: number): number | null {
    const wanted = Math.min(KEPT_MS, Math.max(NEEDS_OVER_MS, this.lastGopMs ?? 0))
    const span = Math.min(wanted, now - this.since)
    if (span < NEEDS_AT_LEAST_MS) return null
    return bitsOf(this.pictures.filter(({ at }) => at >= now - span)) / span
  }
}

const bitsOf = (pictures: readonly DuePicture[]): number =>
  pictures.reduce((sum, { bytes }) => sum + bytes, 0) * 8
