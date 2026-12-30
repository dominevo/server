import type { HubMessage } from '@dominevo/types'
import type { GopVideoCodec } from '../stream-broker/gop-attach/picture-head.js'
import { PICTURE_COUNTS_AT_MOST_MS, RECORDED_AHEAD_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkMeter } from './link-meter.js'
import type { LivePicture } from './live-stream.js'
import { type AckMessage, numbered } from './media-stream.js'
import { isUpTo, PictureLedger } from './picture-ledger.js'
import { type RecordedPlace, RecordedSound } from './recorded-sound.js'
import type { RecordedSoundFrame, RecordedUnit } from './recorded-source.js'
import type { StreamLane } from './scheduler.js'
import type { SessionClock } from './session-clock.js'
import type { SoundLine } from './sound-line.js'
import type { StreamLine } from './stream-line.js'
import { type VideoUnit, VideoUnits } from './video-units.js'

/** Footage that goes on after more than this is another position, and not the next picture. */
const RUN_STEP_MAX_MS = 1_000

export interface RecordedPicturesContext {
  readonly stream: number
  readonly deviceId: number
  readonly lane: StreamLane<LivePicture>
  readonly line: StreamLine
  readonly soundLine: SoundLine
  readonly meter: LinkMeter
  readonly clock: Pick<SessionClock, 'now'>
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
  /** Asked when a run begins. */
  readonly source: () => 'recorded' | 'clip'
  readonly onNotRewritten: (reason: string) => void
  /** The pictures of this position are with the page, or were given up. */
  readonly settled: (seq: number) => void
}

/** Where a picture is; the last one of a position of the finger settles it. */
interface Fate {
  number: number | null
  position: number | null
  gone: boolean
}

interface ReadUnit {
  readonly unit: VideoUnit
  readonly of: RecordedUnit
  readonly fate: Fate
}

interface Run {
  readonly number: number
  readonly atMs: number
  readonly ptsBase: number
  readonly rate: number
}

/**
 * The recorded pictures of one stream (planning#1368). Each run says its position and speed, and the
 * time of a picture follows from the moment it was recorded, so a page knows that moment exactly.
 * Nothing of an older run leaves after a new one was said, and nothing is dropped to keep up: the
 * reader is told to wait.
 */
export class RecordedPictures {
  private readonly ledger = new PictureLedger()
  private units: VideoUnits | null = null
  private codec: GopVideoCodec | null = null
  private run: Run | null = null
  /** A run that waits until the pictures of the one before it have left. */
  private next: ReadUnit[] | null = null
  /** The newest picture taken, sent or not. */
  private newest: RecordedUnit | null = null
  private lastTimeMs = 0
  private lastFate: Fate | null = null
  private pushes: readonly { readonly seq: number; readonly fate: Fate }[] = []
  private readonly fates = new Map<LivePicture, Fate>()
  private waiting: readonly (() => void)[] = []
  /** The reader waits since then. */
  private heldSince: number | null = null
  private heldBeforeMs = 0
  /** The next picture that can be sent is a keyframe. */
  private needsKeyframe = true
  private sentPictures = 0
  private sentBytes = 0
  private kbps = 0
  /** To be said once what waits has left; another position takes it back. */
  private afterLast: (() => void) | null = null
  private closed = false
  private readonly sounds: RecordedSound

  constructor(private readonly context: RecordedPicturesContext) {
    this.sounds = new RecordedSound(context.soundLine, (epochMs) => this.soundAt(epochMs))
  }

  take(unit: RecordedUnit): void {
    if (this.closed) return
    const begins = this.beginsRun(unit)
    if (this.needsKeyframe && !unit.keyframe) return
    const read = this.read(unit)
    if (read === null) return
    this.needsKeyframe = false
    this.newest = unit
    const item: ReadUnit = {
      unit: read,
      of: unit,
      fate: { number: null, position: null, gone: false },
    }
    this.lastFate = item.fate
    if (begins !== null) this.afterLast = null
    if (begins === 'now') this.dropWaiting()
    if (begins !== null) {
      this.giveUpNext()
      // One that waits leaves first, and the newest that waits behind it is the only one.
      if (this.context.lane.waitingPictures > 0) this.next = [item]
      else this.start([item])
    } else if (this.next !== null) this.next.push(item)
    else this.send(item, false)
    this.sounds.goOn()
  }

  /** The sound that belongs to these pictures. */
  sound(frame: RecordedSoundFrame): void {
    if (!this.closed) this.sounds.take(frame)
  }

  /** Nobody listens any more: what waits of the sound is not for whoever listens next. */
  silenced(): void {
    this.sounds.drop()
  }

  /** The recording ends here. @param say runs when its last picture has left. */
  end(say: () => void): void {
    this.afterLast = say
    this.sayEnd()
  }

  /** The pictures since the last position belong to this one. */
  pushed(seq: number): void {
    const fate = this.lastFate
    if (fate === null) return this.context.settled(seq)
    this.pushes = [...this.pushes, { seq, fate }]
    this.settle()
  }

  ready(): Promise<void> | null {
    if (this.closed || !this.isFull) return null
    this.heldSince ??= this.context.clock.now()
    return new Promise((resolve) => {
      this.waiting = [...this.waiting, resolve]
    })
  }

  ack(message: AckMessage): void {
    this.ledger.confirmed(message.seq)
    this.settle(message.seq)
    this.letGoOn()
  }

  /** Something arrived at the other side: a page confirms only now and then. */
  arrived(): void {
    const { lane, meter } = this.context
    if (lane.waitingPictures === 0 && meter.hasArrived(this.ledger.newestPosition)) {
      this.ledger.allArrived()
    }
    this.settle()
    this.letGoOn()
  }

  /** What waits is not wanted any more, and what comes next begins a run. */
  drop(): void {
    this.dropWaiting()
    this.giveUpNext()
    this.run = null
    this.newest = null
    this.needsKeyframe = true
    this.kbps = 0
  }

  needsKbps(): number {
    return this.kbps
  }

  /** How long the reader has had to wait, in all: the link did not keep up with the pictures. */
  get heldMs(): number {
    const { heldSince } = this
    return this.heldBeforeMs + (heldSince === null ? 0 : this.context.clock.now() - heldSince)
  }

  /** Nothing was ever given to it. */
  get isUntouched(): boolean {
    return this.units === null
  }

  close(): Readonly<Record<string, unknown>> {
    this.drop()
    this.closed = true
    this.letGoOn()
    return { recordedPictures: this.sentPictures, recordedBytes: this.sentBytes }
  }

  private soundAt(epochMs: number): RecordedPlace {
    const { run, newest } = this
    if (run === null || newest === null || this.next !== null) return 'later'
    if (run.rate !== 1 || epochMs < run.atMs) return 'never'
    // Pictures that go on behind a hole begin another run, and their sound may come first.
    if (epochMs > newest.epochMs + RUN_STEP_MAX_MS) return 'later'
    return { run: run.number, timeMs: run.ptsBase + epochMs - run.atMs }
  }

  /** The reader waits. What leads in to a moment and a still have no playing time, but they weigh. */
  private get isFull(): boolean {
    return this.aheadMs > RECORDED_AHEAD_MAX_MS || this.context.lane.roomBytes <= 0
  }

  private get aheadMs(): number {
    const first = this.next?.[0]
    const last = this.next?.at(-1)
    const planned =
      first === undefined || last === undefined || first.of.role !== 'play'
        ? 0
        : (last.of.epochMs - first.of.epochMs) / first.of.rate
    return this.ledger.unconfirmedMs + planned
  }

  private beginsRun(unit: RecordedUnit): RecordedUnit['begins'] {
    if (unit.begins !== null) {
      this.needsKeyframe = true
      return unit.begins
    }
    const { newest } = this
    if (newest === null) return 'now'
    if (!unit.keyframe) return null
    const step = unit.epochMs - newest.epochMs
    const goesOn =
      step > 0 && step <= RUN_STEP_MAX_MS && unit.rate === newest.rate && unit.codec === this.codec
    return goesOn && !this.needsKeyframe ? null : 'in-turn'
  }

  private read(unit: RecordedUnit): VideoUnit | null {
    if (this.units === null || this.codec !== unit.codec) {
      this.units = new VideoUnits(unit.codec, this.context.onNotRewritten)
      this.codec = unit.codec
    }
    const result = this.units.take(unit.data, unit.keyframe)
    if (result.ok) return result.unit
    this.needsKeyframe = true
    const { stream, deviceId, logger } = this.context
    logger.warn('media stream: a recorded picture cannot be sent, waiting for a keyframe', {
      tags: { deviceId },
      meta: { stream, reason: result.reason, atMs: Math.round(unit.epochMs) },
    })
    return null
  }

  private start(items: readonly ReadUnit[]): void {
    const [first] = items
    if (first === undefined) return
    const { stream, line, lane, say } = this.context
    // Text goes before everything: what waits of the old run would leave after the word of the new.
    lane.dropRest()
    this.sounds.gaveUp()
    const { rate, epochMs, cmd } = first.of
    const atMs = Math.max(0, Math.round(epochMs))
    const run: Run = { number: line.nextRun(), atMs, ptsBase: line.timeline.beginRun(), rate }
    this.run = run
    this.lastTimeMs = run.ptsBase - 1
    const { number, ptsBase } = run
    say({
      t: 'run',
      stream,
      run: number,
      source: this.context.source(),
      atMs,
      rate,
      ptsBase,
      ...numbered(cmd),
    })
    items.forEach((item, index) => this.send(item, index === 0))
    this.sounds.goOn()
  }

  private send({ unit, of, fate }: ReadUnit, opensRun: boolean): void {
    const { run } = this
    // The carrier may break at any message, and then everything is closed by now.
    if (this.closed || run === null) return
    const placed = Math.round(run.ptsBase + (of.epochMs - run.atMs) / run.rate)
    const timeMs = Math.max(this.lastTimeMs + 1, placed)
    const countsMs =
      of.role === 'play' && !opensRun
        ? Math.min(timeMs - this.lastTimeMs, PICTURE_COUNTS_AT_MOST_MS)
        : 0
    this.lastTimeMs = timeMs
    this.context.line.timeline.reached(timeMs)
    this.ledger.accepted(countsMs)
    const jumped = opensRun && run.number > 1
    const header = {
      run: run.number,
      timeMs,
      jumped,
      burst: of.role === 'prime',
      still: of.role === 'still',
    }
    const bytes = unit.config.byteLength + unit.payload.byteLength
    const picture: LivePicture = {
      timeMs,
      durationMs: countsMs,
      countsMs,
      jumped,
      due: null,
      first: opensRun && this.sentPictures === 0,
      bytes,
      encode: (next) => {
        const written = this.context.line.writer.write(unit, header, next)
        fate.number = written.number
        return written.messages
      },
      sent: (position) => {
        fate.position = position
        this.left(picture, fate, position)
      },
    }
    this.fates.set(picture, fate)
    this.measure(bytes, countsMs)
    this.context.lane.pictures([picture])
  }

  private left(picture: LivePicture, { number }: Fate, position: number): void {
    this.fates.delete(picture)
    this.ledger.left(number ?? 0, picture.countsMs, position)
    this.sentPictures += 1
    this.sentBytes += picture.bytes
    if (this.context.lane.waitingPictures > 0) return
    if (this.next === null) return this.sayEnd()
    const items = this.next
    this.next = null
    this.start(items)
  }

  private sayEnd(): void {
    const { afterLast } = this
    if (afterLast === null || this.next !== null || this.context.lane.waitingPictures > 0) return
    this.afterLast = null
    this.kbps = 0
    afterLast()
  }

  /** What playing takes of the link, over about the last second. */
  private measure(bytes: number, countsMs: number): void {
    if (countsMs <= 0) return
    const weight = Math.min(1, countsMs / 1_000)
    this.kbps = Math.round(this.kbps * (1 - weight) + ((bytes * 8) / countsMs) * weight)
  }

  private dropWaiting(): void {
    this.afterLast = null
    for (const picture of this.context.lane.dropPictures(() => false)) {
      this.ledger.givenUp(picture.countsMs)
      const fate = this.fates.get(picture)
      if (fate !== undefined) fate.gone = true
      this.fates.delete(picture)
    }
    this.context.lane.dropRest()
    this.sounds.drop()
    this.settle()
    this.letGoOn()
  }

  private giveUpNext(): void {
    for (const { fate } of this.next ?? []) fate.gone = true
    this.next = null
    this.settle()
  }

  private settle(confirmed: number | null = null): void {
    const { meter, settled } = this.context
    const isDone = ({ number, position, gone }: Fate): boolean =>
      gone ||
      (position !== null && meter.hasArrived(position)) ||
      (confirmed !== null && number !== null && position !== null && isUpTo(number, confirmed))
    const done = this.pushes.filter(({ fate }) => isDone(fate))
    if (done.length === 0) return
    this.pushes = this.pushes.filter((push) => !done.includes(push))
    for (const { seq } of done) settled(seq)
  }

  private letGoOn(): void {
    if (this.waiting.length === 0) return
    if (!this.closed && this.isFull) return
    this.heldBeforeMs = this.heldMs
    this.heldSince = null
    const waiting = this.waiting
    this.waiting = []
    for (const goOn of waiting) goOn()
  }
}
