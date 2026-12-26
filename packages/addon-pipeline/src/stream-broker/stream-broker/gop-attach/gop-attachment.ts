import { errMsg, type EncodedPacket, type IScopedLogger } from '@dominevo/types'

import { RtpDepacketizer } from '../../rtsp/rtp-depacketizer.js'
import { AccessUnitAssembler } from '../access-unit-assembler.js'
import {
  type GopVideoCodec,
  opensPicture,
  type PictureHead,
  readPictureHead,
  videoCodecOf,
} from './picture-head.js'
import { type ReorderBasis, ReorderProbe, type ReorderVerdict } from './reorder-probe.js'

/** One picture handed to an attached consumer. The buffer is the consumer's to keep. */
export interface GopAttachUnit {
  /** Annex-B access unit: every NAL of one picture, start codes included. */
  readonly data: Buffer
  readonly keyframe: boolean
  /** Ms since the first picture of this run, on the camera's clock. */
  readonly mediaMs: number
  /** Replayed from what the broker held at the attach, not received since. */
  readonly burst: boolean
}

/**
 * Where a run began: at the keyframe of the GOP the broker held, or (with nothing held, or after
 * a source restart) at the next keyframe the camera sent.
 */
export type GopAttachSource = 'current-gop' | 'next-keyframe'

/** Whether the first picture carries its parameter sets, and where they came from. */
export type GopParameterSets = 'in-band' | 'sdp' | 'missing'

/** Known before the first picture of a run leaves. */
export interface GopAttachStart {
  /** 1 for the attach, then one more per source restart: a new clock and maybe a new codec. */
  readonly run: number
  readonly source: GopAttachSource
  readonly codec: GopVideoCodec
  /** Never `undecided`: the first pictures are held until it is not. */
  readonly reordering: ReorderVerdict
  readonly reorderingBasis: ReorderBasis
  readonly parameterSets: GopParameterSets
}

/** What this attach got and what it cost (D382). */
export interface GopAttachReport extends GopAttachStart {
  /** History asked for beyond the current GOP: none, always. */
  readonly requestedMs: 0
  readonly burstUnits: number
  readonly burstBytes: number
  /** Media time of the burst, first picture to last. */
  readonly burstMs: number
  /** Attach (or source restart) to the first picture handed over. */
  readonly waitedMs: number
  /** Time spent handing over the pictures held at the start, burst included. */
  readonly drainMs: number
  /** Pictures that came before a keyframe that decodes, and placeholders. */
  readonly skippedUnits: number
}

export type GopAttachPhase = 'waiting-keyframe' | 'holding' | 'live' | 'closed'

/** The consumer's end of an attach. */
export interface GopAttachHandle {
  readonly phase: GopAttachPhase
  close(): void
}

/** Called synchronously, in this order, from the ingest path: a handler must not block. */
export interface GopAttachHandlers {
  /** Before the first picture of every run. Closing the handle here hands over nothing. */
  onStart(start: GopAttachStart, handle: GopAttachHandle): void
  onUnit(unit: GopAttachUnit, handle: GopAttachHandle): void
  /** Once per run, when the pictures held at its start are handed over and the consumer is live. */
  onAttached?(report: GopAttachReport): void
  /** A stream reported as `none` started to reorder. Called before the picture that showed it. */
  onReordering?(handle: GopAttachHandle): void
  /** The broker ended this attach and nothing more comes. Not called for the consumer's own close. */
  onClosed?(reason: string): void
}

/** What an attachment needs from its broker. */
export interface GopAttachContext {
  readonly deviceId: number | undefined
  readonly brokerId: string
  readonly consumerKind: string
  readonly logger: IScopedLogger | undefined
  /** Read when a run's first packet arrives: a restart may change the codec. */
  readonly codec: () => string | undefined
  readonly sdpParameterSets: () => ReadonlyArray<Buffer> | null
  readonly now: () => number
  readonly onClose: () => void
}

/** What the broker holds of the current GOP. At most one of the two is filled, by source. */
export interface HeldGop {
  readonly rtp: readonly Buffer[]
  readonly accessUnits: readonly EncodedPacket[]
}

export const NOTHING_HELD: HeldGop = { rtp: [], accessUnits: [] }

/** One packet, picture or restart on its way to the attachments that were there when it came. */
export interface AttachDelivery {
  readonly to: readonly GopAttachment[]
  readonly deliver: (attachment: GopAttachment) => void
}

interface Picture {
  readonly data: Buffer
  readonly keyframe: boolean
  /** Unwrapped 90 kHz ticks. */
  readonly ticks: number
}

const TICKS_PER_MS = 90

/**
 * A GOP whose newest picture is older than this is not the current one any more.
 *
 * It bounds the SILENCE, never the age of the keyframe: a camera may send one keyframe a minute
 * and its GOP is current as long as pictures keep arriving. Eight seconds is what the broker's
 * own RTP watchdog waits before it calls a connection dead and dials again. Under it the next
 * picture still continues this GOP; over it the next picture belongs to another connection.
 */
export const HELD_GOP_MAX_SILENCE_MS = 8_000

const ANNEXB_START_CODE = Buffer.from([0, 0, 0, 1])

/**
 * One in-process consumer attached from the current GOP (planning#1368, D1281).
 *
 * It builds its own pictures: first out of the packets the broker already holds, then out of the
 * live ones, through ONE depacketizer and assembler. The picture that was half received at the
 * attach is therefore finished by the next live packets, which is what makes the join exact:
 * no hole, no picture twice. Nothing of it is shared, so no other consumer can notice it.
 *
 * No picture leaves before the run is judged: a keyframe that decodes was found, and it is known
 * whether the stream reorders ({@link ReorderProbe}). With a burst that is settled inside it.
 */
export class GopAttachment implements GopAttachHandle {
  private currentPhase: GopAttachPhase = 'waiting-keyframe'
  private run = 1
  private runStartedAt: number
  private replaying = true
  /** The broker held part of a GOP at the attach: the run may begin in it. */
  private heldAny = false
  private runSource: GopAttachSource = 'next-keyframe'
  private codec: GopVideoCodec | null = null
  private depacketizer: RtpDepacketizer | null = null
  private probe: ReorderProbe | null = null
  private readonly assembler = new AccessUnitAssembler((unit) => {
    this.accept({
      data: unit.annexB,
      keyframe: unit.keyframe,
      ticks: this.unwrap(unit.timestamp),
    })
  })
  private lastTicks: number | null = null
  private firstTicks = 0
  private parameterSets: GopParameterSets = 'in-band'
  private skippedUnits = 0
  private handlerErrors = 0
  /** Pictures judged but not yet handed over, oldest first. */
  private queue: GopAttachUnit[] = []
  private draining = false

  constructor(
    private readonly context: GopAttachContext,
    private readonly handlers: GopAttachHandlers,
  ) {
    this.runStartedAt = context.now()
  }

  get phase(): GopAttachPhase {
    return this.currentPhase
  }

  /**
   * Take what the broker holds. Synchronous, and no handler is called before
   * {@link joinLive}: the caller subscribes to the live packets in between, in the same tick.
   */
  replay(held: HeldGop): void {
    this.heldAny = held.rtp.length > 0 || held.accessUnits.length > 0
    for (const packet of held.rtp) this.pushRtp(packet)
    for (const unit of held.accessUnits) this.pushAccessUnit(unit)
  }

  /** The live subscription is in place: hand the burst over, or say that there is none. */
  joinLive(): void {
    this.replaying = false
    if (this.currentPhase === 'waiting-keyframe') {
      this.reportWaiting(this.heldAny ? 'the held keyframe is still arriving' : 'nothing held')
    }
    this.startWhenJudged()
  }

  pushRtp(packet: Buffer): void {
    if (this.currentPhase === 'closed') return
    this.depacketizer ??= new RtpDepacketizer(this.codecOfRun(this.context.codec()), (nal) => {
      this.assembler.push(nal)
    })
    this.depacketizer.processPacket(packet)
  }

  /** A source that delivers whole pictures and no RTP. */
  pushAccessUnit(packet: EncodedPacket): void {
    if (this.currentPhase === 'closed') return
    if (packet.isPlaceholder === true) {
      this.skippedUnits += 1
      return
    }
    this.codecOfRun(packet.codec)
    this.accept({
      data: packet.data,
      keyframe: packet.keyframe,
      ticks: packet.pts * TICKS_PER_MS,
    })
  }

  /**
   * The source was dialed again: another clock, maybe another codec. What was held of the old
   * connection is dropped, and a new run begins at the next keyframe.
   */
  sourceRestarted(reason: string): void {
    if (this.currentPhase === 'closed') return
    const dropped = this.queue.length
    this.queue = []
    this.depacketizer = null
    this.assembler.reset()
    this.probe = null
    this.codec = null
    this.lastTicks = null
    this.heldAny = false
    this.skippedUnits = 0
    // A run nobody was told about is not over: it only starts from another keyframe.
    if (this.currentPhase === 'live') this.run += 1
    this.runStartedAt = this.context.now()
    this.currentPhase = 'waiting-keyframe'
    this.reportWaiting(reason, dropped)
  }

  close(): void {
    if (this.currentPhase === 'closed') return
    const before = this.currentPhase
    const dropped = this.queue.length
    this.currentPhase = 'closed'
    this.queue = []
    this.depacketizer = null
    this.assembler.reset()
    this.context.onClose()
    if (before === 'live' && dropped === 0 && this.handlerErrors === 0) return
    this.log('gop attach closed with work undone', {
      phase: before,
      handlerErrors: this.handlerErrors,
      droppedUnits: dropped,
      skippedUnits: this.skippedUnits,
      waitedMs: this.context.now() - this.runStartedAt,
    })
  }

  /** The broker is over: close, and tell the consumer, which did not ask for it. */
  end(reason: string): void {
    if (this.currentPhase === 'closed') return
    this.log('gop attach ended by the broker', { phase: this.currentPhase, reason })
    this.close()
    this.call('onClosed', () => this.handlers.onClosed?.(reason))
  }

  private codecOfRun(codec: string | undefined): GopVideoCodec {
    this.codec ??= videoCodecOf(codec)
    return this.codec
  }

  /** RTP timestamps wrap every 13 hours; a reordered picture steps back, never by half a range. */
  private unwrap(timestamp: number): number {
    if (this.lastTicks === null) this.lastTicks = timestamp
    else this.lastTicks += (timestamp - (this.lastTicks % 2 ** 32)) | 0
    return this.lastTicks
  }

  private accept(picture: Picture): void {
    // A handler that closed the attach does so in the middle of a packet with several pictures.
    if (this.currentPhase === 'closed') return
    const codec = this.codecOfRun(undefined)
    const opening = this.currentPhase === 'waiting-keyframe'
    const complete =
      opening && picture.keyframe ? this.withParameterSets(picture.data, codec) : null
    const data = complete ?? picture.data
    const head = readPictureHead(data, codec)

    if (opening) {
      // Joined halfway through a keyframe: it is flagged as one and decodes into garbage.
      if (complete === null || head.slice === null || !opensPicture(head.slice, codec)) {
        this.skippedUnits += 1
        return
      }
      this.currentPhase = 'holding'
      // Read out of the ring, or the held one that live packets finished: nothing was passed over.
      const held = this.replaying || (this.heldAny && this.skippedUnits === 0)
      this.runSource = held ? 'current-gop' : 'next-keyframe'
      this.firstTicks = picture.ticks
      this.probe = new ReorderProbe(codec)
    }

    const known = this.probe?.verdict
    this.probe?.observe(head, picture.ticks)
    if (this.currentPhase === 'live' && known === 'none' && this.probe?.verdict === 'reordered') {
      this.log('gop attach: the stream started to reorder its pictures', { run: this.run })
      this.call('onReordering', () => this.handlers.onReordering?.(this))
    }

    this.queue.push({
      data,
      keyframe: picture.keyframe,
      mediaMs: (picture.ticks - this.firstTicks) / TICKS_PER_MS,
      burst: this.replaying,
    })
    if (this.currentPhase === 'holding') this.startWhenJudged()
    else this.drain()
  }

  /** The first picture must open a decoder by itself: weld the SDP's sets on if it has none. */
  private withParameterSets(data: Buffer, codec: GopVideoCodec): Buffer {
    const head: PictureHead = readPictureHead(data, codec)
    if (head.sps !== null && head.hasPps) {
      this.parameterSets = 'in-band'
      return data
    }
    const sets = this.context.sdpParameterSets()
    if (sets === null || sets.length === 0) {
      this.parameterSets = 'missing'
      return data
    }
    this.parameterSets = 'sdp'
    return Buffer.concat([...sets.flatMap((set) => [ANNEXB_START_CODE, set]), data])
  }

  private startWhenJudged(): void {
    if (this.replaying || this.currentPhase !== 'holding' || this.codec === null) return
    const probe = this.probe
    if (probe === null || probe.verdict === 'undecided') return

    const run = this.run
    const burst = this.queue.filter((unit) => unit.burst)
    const start: GopAttachStart = {
      run,
      source: this.runSource,
      codec: this.codec,
      reordering: probe.verdict,
      reorderingBasis: probe.basis,
      parameterSets: this.parameterSets,
    }
    const startedAt = this.context.now()
    const report = {
      ...start,
      requestedMs: 0 as const,
      burstUnits: burst.length,
      burstBytes: burst.reduce((sum, unit) => sum + unit.data.length, 0),
      burstMs: burst.reduce((widest, unit) => Math.max(widest, unit.mediaMs), 0),
      waitedMs: startedAt - this.runStartedAt,
      skippedUnits: this.skippedUnits,
    }
    this.currentPhase = 'live'
    this.call('onStart', () => this.handlers.onStart(start, this))
    this.drain()
    // Closed, or restarted, by a handler: that attach has already been accounted for.
    if (this.run !== run || !this.isLive()) return
    const attached: GopAttachReport = { ...report, drainMs: this.context.now() - startedAt }
    this.log('gop attach live-edge', { ...attached })
    this.call('onAttached', () => this.handlers.onAttached?.(attached))
  }

  private isLive(): boolean {
    return this.currentPhase === 'live'
  }

  /** One drain at a time: a picture that arrives inside a handler waits for its turn. */
  private drain(): void {
    if (this.draining) return
    this.draining = true
    while (this.currentPhase === 'live') {
      const unit = this.queue.shift()
      if (unit === undefined) break
      this.call('onUnit', () => this.handlers.onUnit(unit, this))
    }
    this.draining = false
  }

  /** A handler that throws loses its own call, and is named once per attach; the count is on close. */
  private call(handler: string, invoke: () => void): void {
    try {
      invoke()
    } catch (err) {
      this.handlerErrors += 1
      if (this.handlerErrors > 1) return
      this.context.logger?.warn('gop attach: the consumer threw, its call was lost', {
        tags: { deviceId: this.context.deviceId },
        meta: { ...this.identity(), handler, error: errMsg(err) },
      })
    }
  }

  private reportWaiting(reason: string, droppedUnits = 0): void {
    this.log('gop attach waits for the next keyframe', { run: this.run, reason, droppedUnits })
  }

  private identity(): Readonly<Record<string, string>> {
    return { brokerId: this.context.brokerId, consumer: this.context.consumerKind }
  }

  private log(message: string, meta: Readonly<Record<string, unknown>>): void {
    this.context.logger?.info(message, {
      tags: { deviceId: this.context.deviceId },
      meta: { ...this.identity(), ...meta },
    })
  }
}
