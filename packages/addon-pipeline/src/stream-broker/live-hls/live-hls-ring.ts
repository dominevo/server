/**
 * The part/segment ring of ONE camera's LL-HLS stream (planning#1359): RAM only, bounded by
 * segments AND bytes, shared by every viewer of that camera x stream.
 *
 * ## Numbering
 *
 * A segment is a run of parts that opens on an INDEPENDENT part (a sync sample); `msn` counts
 * segments from 0 for the life of the ring and never repeats, a part's index counts from 0 inside
 * its segment. A part that arrives before the first sync part belongs to no segment a player could
 * start from, so it is dropped and counted (`leadingDropped`), never held.
 *
 * ## Eviction
 *
 * The in-progress segment is never evicted, so it has its OWN byte cap (`maxOpenSegmentBytes`): a
 * source with a very long or absent GOP would otherwise grow RAM without bound. A part that would
 * overflow it ENDS the ring (`OPEN_SEGMENT_OVERFLOW`) instead of being held: the stream is not
 * servable as LL-HLS, and the producer tears down on the `ended` ring. Complete segments are evicted oldest first until at
 * most `maxSegments` remain and the bytes (init included) fit `maxBytes`; one complete segment
 * always survives a byte overrun, because a ring that dropped it would advertise a window it
 * cannot serve. An evicted segment's parts and bytes go with it.
 *
 * ## Blocking reload
 *
 * `waitForPart(msn, part)` resolves when a playlist that includes that part can be written. It
 * also resolves when that part can NEVER exist because its segment closed without it
 * (`superseded`): the part a preload hint named may be the first part of the NEXT segment, and a
 * client parked on a part that will not come would only time out. The caller answers with the
 * current playlist, which names the real next part.
 */

export interface HlsPart {
  readonly msn: number
  readonly index: number
  readonly durationMs: number
  readonly independent: boolean
  readonly data: Uint8Array
}

export interface HlsSegment {
  readonly msn: number
  readonly parts: readonly HlsPart[]
  /** `true` once the next segment has opened (or the stream ended on it). */
  readonly complete: boolean
  readonly durationMs: number
  readonly bytes: number
}

export interface LiveHlsRingOptions {
  /** Complete segments kept besides the in-progress one. */
  readonly maxSegments: number
  /** The byte ceiling for init + every retained part. */
  readonly maxBytes: number
  /** The byte cap of the in-progress segment alone; exceeding it ends the ring. */
  readonly maxOpenSegmentBytes: number
}

/** The ring's `ended` reason when the in-progress segment outgrew `maxOpenSegmentBytes`. */
export const OPEN_SEGMENT_OVERFLOW = 'open-segment-over-cap'

/** Why a wait ended without the part. */
export type HlsWaitOutcome =
  /** The part exists (or its segment is complete, for a wait without a part). */
  | 'ready'
  /** The part cannot exist any more: its segment closed with fewer parts. */
  | 'superseded'
  /** Asked for a segment further ahead than a live edge can reach (spec: 400). */
  | 'too-far'
  | 'timeout'
  /** The producer ended; no part will come. */
  | 'ended'
  /** Every viewer went and the ring was disposed. */
  | 'disposed'

/** The spec: a blocking reload more than this many segments ahead of the newest is a client error. */
const MAX_MSN_AHEAD = 2

interface MutableSegment {
  readonly msn: number
  readonly parts: HlsPart[]
  complete: boolean
  durationMs: number
  bytes: number
}

interface Waiter {
  readonly msn: number
  readonly part: number | null
  readonly settle: (outcome: HlsWaitOutcome) => void
  timer: ReturnType<typeof setTimeout> | null
}

export class LiveHlsRing {
  private init: Uint8Array | null = null
  private readonly segments: MutableSegment[] = []
  private nextMsn = 0
  private bytes = 0
  private waiters: Waiter[] = []
  private endedReason: string | null = null
  private disposed = false
  private leadingDroppedCount = 0
  private evictedSegments = 0
  private longestCompleteMs = 0

  constructor(private readonly options: LiveHlsRingOptions) {}

  get initSegment(): Uint8Array | null {
    return this.init
  }

  /** Parts that arrived before any sync part and were dropped. */
  get leadingDropped(): number {
    return this.leadingDroppedCount
  }

  /** Segments evicted over the ring's life. */
  get evicted(): number {
    return this.evictedSegments
  }

  /**
   * The longest complete segment the ring ever held, in ms — it survives eviction, so a playlist's
   * TARGETDURATION (which must never shrink for a stream) can be derived from it.
   */
  get longestSegmentMs(): number {
    return this.longestCompleteMs
  }

  /** Non-null once the producer ended. */
  get ended(): string | null {
    return this.endedReason
  }

  get retainedBytes(): number {
    return this.bytes
  }

  /** The init segment replaces the previous one; a respawned child restarts the numbering's input. */
  setInit(data: Uint8Array): void {
    this.bytes += data.length - (this.init?.length ?? 0)
    this.init = data
  }

  /**
   * Add one part. Returns where it landed, or `null` when it was dropped (no sync part seen yet,
   * or the ring has ended).
   */
  addPart(
    data: Uint8Array,
    facts: { readonly durationMs: number; readonly independent: boolean },
  ): { readonly msn: number; readonly index: number } | null {
    if (this.endedReason !== null || this.disposed) return null
    const open = this.segments[this.segments.length - 1]
    const openBytes = open !== undefined && !facts.independent ? open.bytes : 0
    if (open !== undefined && openBytes + data.length > this.options.maxOpenSegmentBytes) {
      this.end(OPEN_SEGMENT_OVERFLOW)
      return null
    }
    let current = this.segments[this.segments.length - 1]
    if (current === undefined || facts.independent) {
      if (!facts.independent) {
        this.leadingDroppedCount += 1
        return null
      }
      if (current !== undefined) this.close(current)
      current = {
        msn: this.nextMsn,
        parts: [],
        complete: false,
        durationMs: 0,
        bytes: 0,
      }
      this.nextMsn += 1
      this.segments.push(current)
    }
    const part: HlsPart = {
      msn: current.msn,
      index: current.parts.length,
      durationMs: facts.durationMs,
      independent: facts.independent,
      data,
    }
    current.parts.push(part)
    current.durationMs += facts.durationMs
    current.bytes += data.length
    this.bytes += data.length
    this.evict()
    this.releaseWaiters()
    return { msn: part.msn, index: part.index }
  }

  /** The producer is over: the open segment is closed and every waiter is released. */
  end(reason: string): void {
    if (this.endedReason !== null) return
    this.endedReason = reason
    const current = this.segments[this.segments.length - 1]
    if (current !== undefined) this.close(current)
    this.releaseWaiters()
  }

  /** Release every waiter and forget the bytes. */
  dispose(): void {
    this.disposed = true
    this.segments.length = 0
    this.init = null
    this.bytes = 0
    for (const waiter of this.waiters.splice(0)) this.settleWaiter(waiter, 'disposed')
  }

  /** The retained segments, oldest first. The in-progress one is last and not `complete`. */
  snapshot(): readonly HlsSegment[] {
    return this.segments.map((s) => ({
      msn: s.msn,
      parts: s.parts,
      complete: s.complete,
      durationMs: s.durationMs,
      bytes: s.bytes,
    }))
  }

  getPart(msn: number, index: number): HlsPart | null {
    return this.segments.find((s) => s.msn === msn)?.parts[index] ?? null
  }

  /** A complete segment's bytes (its parts, concatenated), or `null` while it is open or gone. */
  getSegment(msn: number): Uint8Array | null {
    const segment = this.segments.find((s) => s.msn === msn)
    if (segment === undefined || !segment.complete) return null
    const out = new Uint8Array(segment.bytes)
    let at = 0
    for (const part of segment.parts) {
      out.set(part.data, at)
      at += part.data.length
    }
    return out
  }

  /** The msn of the newest segment (the in-progress one), or `-1` before the first. */
  get newestMsn(): number {
    return this.segments[this.segments.length - 1]?.msn ?? -1
  }

  /**
   * Resolve when the playlist can include `(msn, part)`; without `part`, when segment `msn` is
   * complete. `timeoutMs` bounds the wait: the caller picks it (the spec's three target durations).
   */
  waitForPart(msn: number, part: number | null, timeoutMs: number): Promise<HlsWaitOutcome> {
    const now = this.check(msn, part)
    if (now !== null) return Promise.resolve(now)
    return new Promise<HlsWaitOutcome>((resolve) => {
      const waiter: Waiter = {
        msn,
        part,
        timer: null,
        settle: resolve,
      }
      waiter.timer = setTimeout(() => this.settleWaiter(waiter, 'timeout'), timeoutMs)
      waiter.timer.unref?.()
      this.waiters.push(waiter)
    })
  }

  // ── internals ──────────────────────────────────────────────────────────

  /** `null` = not yet. */
  private check(msn: number, part: number | null): HlsWaitOutcome | null {
    if (this.disposed) return 'disposed'
    if (msn > this.newestMsn + MAX_MSN_AHEAD) return 'too-far'
    const segment = this.segments.find((s) => s.msn === msn)
    const oldest = this.segments[0]
    // Already evicted: the playlist the caller writes is newer than what was asked.
    if (segment === undefined && oldest !== undefined && msn < oldest.msn) return 'ready'
    if (segment !== undefined) {
      if (part === null) {
        if (segment.complete) return 'ready'
      } else if (segment.parts.length > part) {
        return 'ready'
      } else if (this.endedReason !== null) {
        // The segment is closed because the producer ended, not because another one opened.
        return 'ended'
      } else if (segment.complete) {
        return 'superseded'
      }
    }
    if (this.endedReason !== null) return 'ended'
    return null
  }

  private releaseWaiters(): void {
    const stillWaiting: Waiter[] = []
    for (const waiter of this.waiters) {
      const outcome = this.check(waiter.msn, waiter.part)
      if (outcome === null) stillWaiting.push(waiter)
      else this.settleWaiter(waiter, outcome, false)
    }
    this.waiters = stillWaiting
  }

  private settleWaiter(waiter: Waiter, outcome: HlsWaitOutcome, remove = true): void {
    if (waiter.timer !== null) clearTimeout(waiter.timer)
    waiter.timer = null
    if (remove) this.waiters = this.waiters.filter((w) => w !== waiter)
    waiter.settle(outcome)
  }

  private close(segment: MutableSegment): void {
    segment.complete = true
    this.longestCompleteMs = Math.max(this.longestCompleteMs, segment.durationMs)
  }

  private evict(): void {
    for (;;) {
      const complete = this.segments.filter((s) => s.complete).length
      const oldest = this.segments[0]
      if (oldest === undefined || !oldest.complete) return
      const tooMany = complete > this.options.maxSegments
      const tooBig = this.bytes > this.options.maxBytes && complete > 1
      if (!tooMany && !tooBig) return
      this.segments.shift()
      this.bytes -= oldest.bytes
      this.evictedSegments += 1
    }
  }
}
