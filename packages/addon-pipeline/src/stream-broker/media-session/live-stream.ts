import type { HubMessage } from '@dominevo/types'
import type {
  GopAttachHandle,
  GopAttachHandlers,
  GopAttachReport,
  GopAttachStart,
  GopAttachUnit,
} from '../stream-broker/gop-attach/gop-attachment.js'
import { DeliveryRecord, type DuePicture } from './delivery-record.js'
import { BURST_DRAIN_MAX_MS, LIVE_RESUME_MS, LIVE_UNCONFIRMED_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type { LiveSound } from './live-source.js'
import {
  type AckMessage,
  type MediaStream,
  numbered,
  type StreamCommand,
  type StreamEnd,
} from './media-stream.js'
import { PictureClock } from './picture-clock.js'
import { PictureLedger } from './picture-ledger.js'
import type { OutgoingPicture, StreamLane } from './scheduler.js'
import type { SessionClock } from './session-clock.js'
import { SoundLine } from './sound-line.js'
import { StandStill, type StandStillReason } from './stand-still.js'
import { StreamLine } from './stream-line.js'
import { StreamSound } from './stream-sound.js'
import { type StreamValueSources, StreamValues } from './stream-values.js'
import type { ValueGrant } from './value-access.js'
import type { PlacedPicture } from './stream-timeline.js'
import { type VideoUnit, VideoUnits } from './video-units.js'

export interface LiveStreamContext {
  readonly stream: number
  readonly deviceId: number
  readonly lane: StreamLane<LivePicture>
  /** Its runs, times and configs, when they go on from another source. Absent: they begin here. */
  readonly line?: StreamLine
  readonly meter: LinkMeter
  readonly clock: SessionClock
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
  /** This stream cannot go on. The owner tells the page, writes the line and closes it. */
  readonly end: (end: StreamEnd) => void
  /** A sequence set of this camera could not be made to say "no reordering". */
  readonly onNotRewritten: (reason: string) => void
  /** The start of a run is out, or was given up: what is sent from here on is live. */
  readonly onCaughtUp?: () => void
  readonly sound?: LiveSound
  /** The stream was opened with sound. */
  readonly withSound?: boolean
  /** What the page wants and was told of sound, when that goes on from another source. */
  readonly soundLine?: SoundLine
  /** The number of the command that its first run answers. */
  readonly answers?: number
  /** The values of cameras. Absent: none are placed on this stream. */
  readonly values?: StreamValueSources
  /** Which kinds of values this stream is given, as the session last answered. Absent: none. */
  readonly grant?: ValueGrant
}

/** What the queue and the ledger need to know of a picture besides its bytes. */
export interface PictureFacts extends PlacedPicture {
  /** Its share of what the page owes a confirmation for: 0 while the stream catches up. */
  readonly countsMs: number
  /** The time or the source jumped before it. */
  readonly jumped: boolean
}

export interface LivePicture extends OutgoingPicture, PictureFacts {
  /** `null` for a picture of the start of a run: it says nothing about keeping up. */
  readonly due: DuePicture | null
}

/** What to do with other pictures whose start is there. */
export type StartVerdict = 'now' | 'at-keyframe' | 'never'

/** The start of a run, until nothing newer waits behind the picture that leaves. */
interface CatchUp {
  readonly report: GopAttachReport
  readonly startedAt: number
  readonly cancelDeadline: () => void
}

interface LiveStreamCounts {
  readonly sent: number
  readonly dropped: number
  /** Times it dropped, not pictures. */
  readonly drops: number
  readonly maxUnconfirmedMs: number
  /** From `open` answered to the first picture handed to the carrier. */
  readonly firstPictureMs: number | null
  readonly pageBufferMs: number | null
}

/** Who asked for other pictures is told once. */
export interface PictureChange {
  /**
   * Whether this start is shown now, or its next keyframe is waited for because the start weighs too
   * much for the link, or it is not shown at all. Absent: now.
   */
  judge?(report: GopAttachReport): StartVerdict
  /**
   * The keyframe a passed over start was waited for is there. `null`: it is shown. Else it is not,
   * the pictures served go on, and this is called once they were given up.
   */
  judgeKeyframe?(bytes: number): (() => void) | null
  /** They are served from here on; said before the first of them. */
  changed(): void
  /** The pictures served go on. */
  failed(detail: string): void
}

const NOTHING_YET: LiveStreamCounts = {
  sent: 0,
  dropped: 0,
  drops: 0,
  maxUnconfirmedMs: 0,
  firstPictureMs: null,
  pageBufferMs: null,
}

/**
 * One live picture stream on a connection (planning#1368).
 *
 * It starts with what the broker holds of the current GOP: the keyframe to be shown, the pictures
 * after it to be decoded only, for as long as a newer one waits behind them. Then it is live, and
 * its page never has more than `LIVE_UNCONFIRMED_MAX_MS` of pictures to confirm: over that the
 * stream gives up what waits and stands still until a keyframe. Other streams do not notice.
 */
export class LiveStream implements MediaStream {
  private readonly line: StreamLine
  private readonly ledger = new PictureLedger()
  private readonly openedAt: number
  private handle: GopAttachHandle | null = null
  /** Attached for {@link changeTo}, and not shown yet. */
  private next: { cancel(): void } | null = null
  /** What the camera made since it is live, and what of it arrived. */
  readonly delivery: DeliveryRecord
  private units: VideoUnits | null = null
  private run = 0
  /** The page was told what an attach cost. */
  private attachSaid = false
  /** What the broker hands over at the start of a run, until it says that this is all. */
  private held: GopAttachUnit[] | null = null
  private catchUp: CatchUp | null = null
  private readonly standStill = new StandStill()
  /** It stands still because the link is behind. Else because of the page, or of a picture. */
  private isLinkBehind = false
  private readonly pictures = new PictureClock()
  /** The place of sound the page was told last. */
  private clockTold: number | null = null
  private readonly sound: StreamSound | null
  private readonly soundLine: SoundLine
  private readonly values: StreamValues | null
  private answers: number | undefined
  private counts = NOTHING_YET
  private closed = false

  constructor(private readonly context: LiveStreamContext) {
    this.openedAt = context.clock.now()
    this.line = context.line ?? new StreamLine(context.stream)
    const { sound, withSound = false, clock, answers } = context
    this.answers = answers
    this.soundLine = context.soundLine ?? new SoundLine(context, withSound)
    this.sound =
      sound === undefined
        ? null
        : new StreamSound({ clock, sound, pictures: this.pictures, line: this.soundLine })
    this.delivery = new DeliveryRecord((at) => context.meter.hasArrived(at), this.openedAt)
    const { stream, deviceId, values: sources, lane, logger, grant } = context
    this.values =
      sources === undefined
        ? null
        : new StreamValues({
            ...{ stream, deviceId, clock, sources, lane, logger },
            pictures: this.pictures,
            ...(grant === undefined ? {} : { grant }),
          })
  }

  get liveState(): 'loading' | 'live' {
    return this.run === 0 || this.standStill.on ? 'loading' : 'live'
  }

  attach(attach: (handlers: GopAttachHandlers) => GopAttachHandle): void {
    const handle = attach({
      onStart: (start) => this.beginRun(start),
      onUnit: (unit) => this.receive(unit),
      onAttached: (report) => this.startRun(report),
      onReordering: () => this.fail('the stream reorders its pictures'),
      onClosed: (reason) => this.lost(reason),
    })
    // A handler may have ended the stream before the broker returned the handle.
    if (this.closed) return handle.close()
    this.handle = handle
    // An attach made while the broker is stopping comes back closed, and no handler is told.
    if (handle.phase === 'closed') return this.lost('the broker is stopping')
    const { say, stream } = this.context
    if (this.run === 0) say({ t: 'state', stream, state: 'loading' })
  }

  /**
   * Goes over to other pictures of the same camera once their first keyframe is there; until then
   * the ones served go on. The page sees a new run, as when the source is dialled again. A change
   * that was asked for before and is not there yet is given up without a word.
   */
  changeTo(attach: (handlers: GopAttachHandlers) => GopAttachHandle, told: PictureChange): void {
    if (this.closed) return
    this.keepPictures()
    let phase: 'before' | 'at-keyframe' | 'served' | 'given up' = 'before'
    const phaseNow = (): typeof phase => phase
    let start: GopAttachStart | null = null
    let own: GopAttachHandle | null = null
    let held: readonly GopAttachUnit[] = []
    /** The keyframe of a start that is not shown. */
    let passedOver: GopAttachUnit | null = null
    const cancel = (): void => {
      phase = 'given up'
      own?.close()
    }
    const next = { cancel }
    const isWaiting = (): boolean => phase === 'before' || phase === 'at-keyframe'
    const giveUp = (detail: string): void => {
      if (!isWaiting()) return
      cancel()
      if (this.next === next) this.next = null
      told.failed(detail)
    }
    const serve = (begins: GopAttachStart, report: GopAttachReport): void => {
      phase = 'served'
      this.next = null
      this.handle?.close()
      this.handle = own
      told.changed()
      this.beginRun(begins)
      if (passedOver !== null) this.units?.learn(passedOver.data)
      this.held = [...held]
      this.startRun(report)
    }
    this.next = next
    const handle = attach({
      onStart: (begins) => {
        if (phase === 'served') return this.beginRun(begins)
        if (begins.reordering === 'reordered') return giveUp('the stream reorders its pictures')
        if (!isWaiting()) return
        phase = 'before'
        start = begins
        held = []
        passedOver = null
      },
      onUnit: (unit) => {
        if (phase === 'served') return this.receive(unit)
        if (phase === 'before') held = [...held, unit]
        if (phase !== 'at-keyframe' || !unit.keyframe || start === null) return
        const passedUp = told.judgeKeyframe?.(unit.data.byteLength) ?? null
        if (passedUp !== null) {
          cancel()
          if (this.next === next) this.next = null
          return passedUp()
        }
        held = [unit]
        serve(start, startingAt(unit, start))
      },
      onAttached: (report) => {
        if (phase === 'served') return this.startRun(report)
        if (phase !== 'before' || start === null) return
        const verdict = told.judge?.(report) ?? 'now'
        if (verdict === 'never') return giveUp('its start says that it is too much')
        if (verdict === 'now') return serve(start, report)
        phase = 'at-keyframe'
        passedOver = held[0] ?? null
        held = []
      },
      onReordering: () => {
        if (phase === 'served') this.fail('the stream reorders its pictures')
        else giveUp('the stream reorders its pictures')
      },
      onClosed: (reason) => {
        if (phase === 'served') this.lost(reason)
        else giveUp(reason)
      },
    })
    if (handle.phase === 'closed') giveUp('the broker is stopping')
    // The handlers may have been called before the broker returned the handle.
    if (this.closed || phaseNow() === 'given up') return handle.close()
    own = handle
    if (phaseNow() === 'served') this.handle = handle
  }

  /** Other pictures that were asked for, and are not there yet, are not wanted any more. */
  keepPictures(): void {
    this.next?.cancel()
    this.next = null
  }

  needsKbps(): number {
    return this.delivery.needsKbps(this.context.clock.now()) ?? 0
  }

  ack(message: AckMessage): void {
    this.ledger.confirmed(message.seq)
    this.counts = { ...this.counts, pageBufferMs: message.bufferMs }
  }

  command(message: StreamCommand): boolean {
    if (message.t !== 'setAudio' || this.sound === null) return false
    this.sound.set(message.on)
    return true
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.catchUp?.cancelDeadline()
    this.catchUp = null
    this.handle?.close()
    this.keepPictures()
    this.sound?.close()
    this.values?.close()
    this.context.lane.close()
    return this.facts()
  }

  facts(): Readonly<Record<string, unknown>> {
    const now = this.context.clock.now()
    const openMs = Math.round(now - this.openedAt)
    const stood = this.standStill.facts(now)
    const picture = this.units?.picture ?? null
    return {
      ...this.counts,
      ...stood,
      unconfirmedMs: Math.round(this.ledger.unconfirmedMs),
      openMs,
      ...(picture === null ? {} : { picture }),
      ...this.soundLine.facts(),
    }
  }

  private fail(detail: string): void {
    if (!this.closed) this.context.end({ reason: 'failed', fallback: true, detail })
  }

  private lost(detail: string): void {
    if (!this.closed) this.context.end({ reason: 'source-lost', fallback: false, detail })
  }

  /** The source was dialed, for the first time or again: another clock, maybe another codec. */
  private beginRun(start: GopAttachStart): void {
    if (this.closed) return
    if (start.reordering === 'reordered') return this.fail('the stream reorders its pictures')
    // The page throws the pictures of an older run away.
    this.leaveOut(this.giveUpWaiting(() => false))
    this.endCatchUp('interrupted')
    this.movesAgain()
    this.units = new VideoUnits(start.codec, this.context.onNotRewritten)
    this.held = []
  }

  private receive(unit: GopAttachUnit): void {
    if (this.closed) return
    if (this.held === null) this.takeLive(unit)
    else this.held.push(unit)
  }

  private startRun(report: GopAttachReport): void {
    const held = this.held
    this.held = null
    if (this.closed || held === null) return
    const { stream, clock, say, lane } = this.context
    this.run = this.line.nextRun()
    this.standStill.forgetHole()
    this.delivery.begin(clock.now())
    // From the first one held, which is the one placed at `ptsBase`: a start that was waited for
    // begins at a later keyframe, whose time on the clock of its source is not 0.
    const firstMs = held[0]?.mediaMs ?? 0
    const newestMs =
      held.reduce((newest, unit) => Math.max(newest, unit.mediaMs), firstMs) - firstMs
    const atMs = Math.max(0, Math.round(clock.wallNow() - newestMs))
    const ptsBase = this.line.timeline.beginRun()
    this.pictures.begin(ptsBase + newestMs, clock.now())
    this.values?.begin(this.run, { atMs, ptsBase }, ptsBase + newestMs)
    const answers = numbered(this.answers)
    this.answers = undefined
    say({ t: 'run', stream, run: this.run, source: 'live', atMs, rate: 1, ptsBase, ...answers })
    say({ t: 'state', stream, state: 'live' })
    // The carrier may break at any message, and then this stream is closed by now.
    if (this.closed) return
    this.saysClock()
    if (this.closed) return
    this.sound?.begin(this.run, ptsBase)
    if (this.closed) return

    const items: LivePicture[] = []
    for (const unit of held) {
      const placed = this.line.timeline.place(unit.mediaMs)
      const picture = this.standStill.on ? null : this.read(unit)
      if (picture === null) {
        if (!this.standsStill('unreadable picture')) return
        this.leaveOut([placed])
        continue
      }
      const jumped = items.length === 0 && this.run > 1
      const facts = { ...placed, countsMs: 0, jumped, due: null }
      items.push(this.pictureOf(picture, facts, items.length === 0))
    }
    if (items.length === 0) return this.fail('the first picture cannot be sent')
    const cancelDeadline = clock.after(BURST_DRAIN_MAX_MS, () => this.catchUpFailed())
    this.catchUp = { report, startedAt: clock.now(), cancelDeadline }
    const weighs = items.reduce((sum, item) => sum + item.bytes, 0)
    if (weighs <= lane.roomBytes) return lane.pictures(items)
    if (!this.standsStill('burst too big')) return
    this.leaveOut(items.slice(1))
    lane.pictures(items.slice(0, 1))
  }

  /**
   * Where sound is placed on this run from now on. A page that plays the sound of the camera from a
   * stream without pictures places it by this, and so keeps it with the picture as the hub would.
   */
  private saysClock(): void {
    const { stream, clock, say } = this.context
    this.clockTold = this.pictures.zero
    const timeMs = Math.round(this.pictures.timeOf(clock.now()))
    if (timeMs < 0) return
    say({ t: 'clock', stream, run: this.run, atMs: Math.round(clock.wallNow()), timeMs })
  }

  private takeLive(unit: GopAttachUnit): void {
    const placed = this.line.timeline.place(unit.mediaMs)
    this.pictures.came(placed.timeMs, this.context.clock.now())
    if (this.pictures.zero !== this.clockTold) this.saysClock()
    this.values?.came(placed.timeMs)
    const picture = this.read(unit)
    if (picture === null) {
      if (this.standsStill('unreadable picture')) this.leaveOut([placed])
      return
    }
    const bytes = picture.config.byteLength + picture.payload.byteLength
    const due = this.delivery.due(bytes, unit.keyframe, this.context.clock.now())
    const countsMs = this.catchUp === null ? placed.durationMs : 0
    const tooMuch = this.standStill.on ? null : this.tooMuch(countsMs, picture.payload.byteLength)
    if (tooMuch !== null) this.drop(tooMuch)
    const jumped = this.standStill.on
    if (jumped && !(unit.keyframe && this.mayResume())) {
      this.isLinkBehind ||= this.delivery.isLinkBehind(this.context.clock.now())
      this.notSent([due])
      return this.leaveOut([placed])
    }
    if (jumped) this.resume()
    this.ledger.accepted(countsMs)
    const owed = Math.round(this.ledger.unconfirmedMs)
    this.counts = { ...this.counts, maxUnconfirmedMs: Math.max(this.counts.maxUnconfirmedMs, owed) }
    const facts = { ...placed, countsMs, jumped, due }
    this.context.lane.pictures([this.pictureOf(picture, facts, false)])
  }

  /** `null`: this picture cannot be sent, and what follows it needs a keyframe. */
  private read(unit: GopAttachUnit): VideoUnit | null {
    const result = this.units?.take(unit.data, unit.keyframe)
    if (result === undefined) return null
    if (result.ok) return result.unit
    if (result.reason === 'no-parameter-sets' || result.reason === 'unreadable-parameter-set') {
      this.fail(result.reason)
      return null
    }
    this.context.logger.warn('media stream: a picture cannot be sent, waiting for a keyframe', {
      tags: { deviceId: this.context.deviceId },
      meta: { stream: this.context.stream, reason: result.reason, bytes: unit.data.byteLength },
    })
    return null
  }

  private tooMuch(countsMs: number, bytes: number): StandStillReason | null {
    if (this.ledger.unconfirmedMs + countsMs > LIVE_UNCONFIRMED_MAX_MS) return 'page behind'
    return bytes > this.context.lane.roomBytes ? 'too heavy' : null
  }

  /** From here to the next keyframe the picture stands still. @returns whether the stream is open. */
  private standsStill(reason: StandStillReason): boolean {
    const { clock, say, stream } = this.context
    if (this.closed) return false
    const isLinkBehind = this.isOfTheLink(reason)
    this.isLinkBehind = isLinkBehind || (this.standStill.on && this.isLinkBehind)
    if (this.standStill.begin(reason, clock.now())) say({ t: 'state', stream, state: 'loading' })
    return !this.closed
  }

  /**
   * What the page owes is known by its confirmations, and a page that is slow or hidden owes as much
   * as one at the end of a slow link: there only what the connection confirmed tells them apart.
   */
  private isOfTheLink(reason: StandStillReason): boolean {
    if (reason === 'unreadable picture') return false
    return reason !== 'page behind' || this.delivery.isLinkBehind(this.context.clock.now())
  }

  /** For the record: only what the link cost counts as lost. */
  private notSent(pictures: readonly DuePicture[]): void {
    if (this.isLinkBehind) this.delivery.lost(pictures)
    else this.delivery.excuse(pictures)
  }

  private movesAgain(): void {
    const { clock, stream, deviceId, logger } = this.context
    const stood = this.standStill.end(clock.now())
    if (stood === null) return
    const meta = { stream, ...stood, leftOut: this.standStill.hole.pictures }
    logger.info('media stream stood still', { tags: { deviceId }, meta })
  }

  /**
   * The keyframe the stream went on with is kept: on a slow link it leaves for longer than a page
   * may owe, and to give it up each time would fill the link and never show a picture.
   */
  private drop(reason: StandStillReason): void {
    this.counts = { ...this.counts, drops: this.counts.drops + 1 }
    // Judged before they are marked: one that was given up does not say that the link is behind.
    if (!this.standsStill(reason)) return
    const gone = this.giveUpWaiting((item) => item.first || item.jumped)
    this.notSent(gone.flatMap(({ due }) => (due === null ? [] : [due])))
    this.leaveOut(gone)
  }

  /**
   * The page confirms at a picture that arrives a while after the one it confirmed before. Pictures
   * that came all at once are therefore confirmed by the NEXT one, and a stream that waited for
   * that would wait for ever: it also goes on when everything it sent has arrived.
   * Never behind a keyframe that is still leaving: they would pile up.
   */
  private mayResume(): boolean {
    if (this.context.lane.waitingPictures > 0) return false
    if (this.ledger.unconfirmedMs <= LIVE_RESUME_MS) return true
    if (!this.context.meter.hasArrived(this.ledger.newestPosition)) return false
    this.ledger.allArrived()
    return this.ledger.unconfirmedMs <= LIVE_RESUME_MS
  }

  private resume(): void {
    const { pictures, durationMs } = this.standStill.hole
    this.movesAgain()
    this.standStill.forgetHole()
    const { stream, say } = this.context
    say({ t: 'state', stream, state: 'live' })
    if (pictures > 0) say({ t: 'drop', stream, pictures, durationMs: Math.round(durationMs) })
  }

  private leaveOut(pictures: readonly Pick<PlacedPicture, 'durationMs'>[]): void {
    this.counts = { ...this.counts, dropped: this.counts.dropped + pictures.length }
    this.standStill.leaveOut(pictures)
  }

  private giveUpWaiting(keep: (item: LivePicture) => boolean): readonly LivePicture[] {
    const gone = this.context.lane.dropPictures(keep)
    for (const item of gone) this.ledger.givenUp(item.countsMs)
    return gone
  }

  private pictureOf(
    unit: VideoUnit,
    facts: PictureFacts & Pick<LivePicture, 'due'>,
    opensRun: boolean,
  ): LivePicture {
    const { run, context } = this
    let number = 0
    return {
      ...facts,
      first: opensRun && this.counts.sent === 0,
      bytes: unit.config.byteLength + unit.payload.byteLength,
      encode: (next) => {
        // The keyframe of a run is shown at once; what a newer picture waits behind is not.
        const burst = this.catchUp !== null && !opensRun && context.lane.waitingPictures > 1
        const { timeMs, jumped } = facts
        const written = this.line.writer.write(unit, { run, timeMs, jumped, burst }, next)
        number = written.number
        return written.messages
      },
      sent: (position) => {
        if (facts.due !== null) facts.due.position = position
        this.pictureLeft(number, facts.countsMs, position)
      },
    }
  }

  private pictureLeft(number: number, countsMs: number, position: number): void {
    this.ledger.left(number, countsMs, position)
    const { clock, lane } = this.context
    const firstPictureMs = this.counts.firstPictureMs ?? Math.round(clock.now() - this.openedAt)
    this.counts = { ...this.counts, sent: this.counts.sent + 1, firstPictureMs }
    this.sound?.pictureSent()
    if (this.catchUp !== null && lane.waitingPictures === 0) this.endCatchUp('caught up')
  }

  /** The deadline of a burst: its first picture still leaves, the rest would only be late. */
  private catchUpFailed(): void {
    this.drop('burst too slow')
    this.endCatchUp('too slow')
  }

  /**
   * What the attach gave and cost (D382): one line in the log per run, and once to the page, of the
   * first run that was not cut short by the next one.
   */
  private endCatchUp(outcome: 'caught up' | 'too slow' | 'interrupted'): void {
    if (this.catchUp === null) return
    const { report, startedAt, cancelDeadline } = this.catchUp
    this.catchUp = null
    cancelDeadline()
    const { stream, clock, say, logger, deviceId } = this.context
    const { burstMs, burstBytes, source, waitedMs, skippedUnits } = report
    const cost = {
      burstMs: Math.round(burstMs),
      burstBytes,
      drainMs: Math.round(clock.now() - startedAt),
      source,
    }
    logger.info('media stream attach', {
      tags: { deviceId },
      meta: {
        stream,
        run: this.run,
        outcome,
        requestedMs: report.requestedMs,
        ...cost,
        waitedMs: Math.round(waitedMs),
        skippedUnits,
        droppedPictures: this.standStill.hole.pictures,
        firstPictureMs: this.counts.firstPictureMs,
      },
    })
    if (outcome === 'interrupted') return
    if (!this.attachSaid) say({ t: 'attach', stream, ...cost })
    this.attachSaid = true
    this.sound?.startIsOver()
    if (!this.closed) this.context.onCaughtUp?.()
  }
}

/** The report of a start that was not shown: the run begins at this keyframe instead. */
const startingAt = (unit: GopAttachUnit, start: GopAttachStart): GopAttachReport => ({
  ...start,
  source: 'next-keyframe',
  requestedMs: 0,
  burstUnits: 1,
  burstBytes: unit.data.byteLength,
  burstMs: 0,
  waitedMs: 0,
  drainMs: 0,
  skippedUnits: 0,
})
