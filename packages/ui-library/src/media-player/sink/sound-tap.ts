/**
 * Sound of the hub -> a track for whoever records the picture, at the picture, and heard by nobody. It
 * has nothing to do with the element that a person hears: neither changes the other. The track is one
 * for as long as it is lent, whatever the pictures come from, and silent where there is no sound.
 */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import type { MediaSourceChoice } from './media-source'
import { decodeChunk, framerOf, LEAD_FRAMES, type SoundChunk } from './sound-chunks'
import type {
  SoundContext,
  SoundGain,
  SoundOutlet,
  SoundPiece,
  SoundStillness,
} from './sound-context'
import { frameMsOf, type SoundFrame, SoundFrames } from './sound-frames'
import { BEHIND_MAX_MS, FADE_S, READY_S, SoundPlacing } from './sound-placing'
import type { PictureMoment, SoundLimit } from './sound-sink'
import type { PicturePart } from './timeline'

const TICK_MS = 100
/** The picture did not move for so long. */
const STANDING_MS = 300
/** What is decoded at once is at least so long. */
const CHUNK_MS = 60
/** So far beyond the picture sound is placed: a page that is busy for a while does not interrupt it. */
const AHEAD_MS = 400
/** To decode it, and to place it. */
const READY_MS = READY_S * 1000 + 10
/** Longer than from one frame to the next. */
const NEXT_COMES_MS = 100
/** A hole in the sound that is not closed. */
const HOLE_MS = 150
/** One bad frame is no bad stream. */
const BROKEN_MAX = 3
const REST_MS = 1_000
/** More than are placed ahead at once. */
const PIECES_MAX = 32

/** `standing`: the picture stands. `late`: the sound comes too late to be at the picture. */
export type TapState = 'waiting' | 'sounding' | 'standing' | 'late' | 'failed'

export interface SoundTapInput {
  readonly context: SoundContext
  readonly choice: Pick<MediaSourceChoice, 'canPlay'>
  readonly pictureNow: () => PictureMoment | null
  readonly changed: () => void
  readonly now: () => number
}

/** Stretches that follow each other, with one gain to end them all. */
interface Series {
  readonly part: PicturePart
  readonly bus: SoundGain
  /** Decoded, or being decoded. */
  readonly last: SoundFrame | null
  /** Where it began. */
  readonly first: SoundFrame
  readonly pieces: readonly SoundPiece[]
}

export class SoundTap {
  private readonly frames = new SoundFrames()
  private readonly placing = new SoundPlacing()
  private readonly out: SoundGain
  private readonly stillness: SoundStillness
  private readonly tick: ReturnType<typeof setInterval>
  private series: Series | null = null
  private isDecoding = false
  private failures = 0
  private restsUntil = 0
  private lateSince: number | null = null
  private endsAtS = 0
  private picture: { readonly moment: PictureMoment; readonly since: number } | null = null
  private isOver = false
  private told: TapState = 'waiting'

  constructor(private readonly input: SoundTapInput) {
    this.out = input.context.createGain()
    // While nothing at all goes into a track, WebKit records nothing: also no picture, and its file is shorter.
    this.stillness = input.context.createConstantSource()
    this.stillness.offset.setValueAtTime(0, 0)
    this.stillness.connect(this.out)
    this.stillness.start()
    this.tick = setInterval(() => this.follow(), TICK_MS)
  }

  get state(): TapState {
    return this.told
  }

  /** One for each who asks: what is done to one track does nothing to another. */
  makeOutlet(): SoundOutlet {
    const outlet = this.input.context.createMediaStreamDestination()
    this.out.connect(outlet)
    return outlet
  }

  /** It is given back. An outlet has nothing behind it to cut: what goes into it is cut here. */
  dropOutlet(outlet: SoundOutlet): void {
    this.out.disconnect(outlet)
  }

  knows(part: PicturePart): boolean {
    return this.frames.has(part)
  }

  /** @returns why frames of it are not taken. */
  config(part: PicturePart, config: AudioConfig | null): SoundLimit | null {
    const mime = config === null ? null : this.frames.config(part, config)
    const series = this.frames.seriesOf(part)
    const isDecoded = series !== null && framerOf(series) !== null
    if (mime !== null && isDecoded && this.input.choice.canPlay(mime)) return null
    this.frames.forget(part)
    return mime === null ? 'no usable config' : 'codec'
  }

  frame(part: PicturePart, timeMs: number, payload: Uint8Array): void {
    if (this.isOver) return
    this.frames.take(part, timeMs, payload)
    this.follow()
  }

  /** The view has nothing to hear any more. */
  silence(): void {
    this.cuts()
    this.is('waiting')
  }

  close(): void {
    if (this.isOver) return
    this.cuts()
    this.isOver = true
    clearInterval(this.tick)
    this.stillness.stop()
    this.out.disconnect()
  }

  private follow(): void {
    if (this.isOver) return
    const { context } = this.input
    if (context.state !== 'running') return this.silence()
    const moment = this.input.pictureNow()
    // It is being moved: what was placed goes on until it is known where to.
    if (moment === null) return this.hears()
    if (this.stoodMs(moment) >= STANDING_MS) {
      this.cuts()
      return this.is('standing')
    }
    if (this.series !== null && this.isElsewhere(this.series, moment)) this.cuts()
    this.series ??= this.begins(moment)
    this.decodesNext(moment)
    this.hears()
  }

  /** The picture went where what comes next does not belong. */
  private isElsewhere(
    { part, first, last }: Series,
    { part: shown, timeMs }: PictureMoment,
  ): boolean {
    if (part !== shown) return true
    const here = last ?? first
    const due = this.frames.dueAt(part, timeMs - this.placing.behindMs)
    if (due === null) return this.frames.newest(part)?.series !== here.series
    return due.series !== here.series || due.timeMs - here.timeMs > HOLE_MS + CHUNK_MS
  }

  private begins({ part, timeMs }: PictureMoment): Series | null {
    const wantedMs = timeMs - this.placing.behindMs
    // One that can still be whole, if there is one: else it comes later than its picture.
    const next = this.frames.startingAt(part, wantedMs + READY_MS)
    const isSoon = next !== null && next.timeMs <= wantedMs + AHEAD_MS
    const late = isSoon ? null : (this.frames.dueAt(part, wantedMs) ?? this.newest(part, timeMs))
    // The next one may be in time. Taken for late, the sound would stay behind for long.
    this.lateSince = late === null ? null : (this.lateSince ?? this.input.now())
    const isLate = this.lateSince !== null && this.input.now() - this.lateSince >= NEXT_COMES_MS
    const first = isSoon ? next : isLate ? late : null
    if (first === null) return null
    this.lateSince = null
    const bus = this.input.context.createGain()
    bus.connect(this.out)
    return { part, bus, last: null, first, pieces: [] }
  }

  /** It comes later than its picture: how much later shows when it is placed. */
  private newest(part: PicturePart, timeMs: number): SoundFrame | null {
    const last = this.frames.newest(part)
    if (last === undefined || last.timeMs > timeMs) return null
    return timeMs - last.timeMs <= BEHIND_MAX_MS ? last : null
  }

  private decodesNext({ timeMs }: PictureMoment): void {
    const { series } = this
    if (series === null || this.isDecoding || this.input.now() < this.restsUntil) return
    const next = this.nextOf(series)
    const [first] = next
    if (first === undefined) return
    if (first.timeMs - timeMs + this.placing.behindMs > AHEAD_MS) return
    const lead = this.frames.before(first, LEAD_FRAMES)
    this.series = { ...series, last: next.at(-1) ?? null }
    this.isDecoding = true
    void decodeChunk(this.input.context, lead, next).then((chunk) => {
      this.isDecoding = false
      if (this.isOver) return
      // The picture went elsewhere meanwhile.
      if (this.series?.bus === series.bus) this.decoded(chunk)
      this.follow()
    })
  }

  /** As many as are decoded at once. None: they are not all here. */
  private nextOf({ first, last }: Series): readonly SoundFrame[] {
    const here = last === null ? this.frames.from(first) : this.frames.from(last).slice(1)
    const [next] = here
    if (next === undefined) return []
    const count = Math.ceil(CHUNK_MS / frameMsOf(next))
    const chunk = here.slice(0, count)
    const hole = chunk.findIndex(
      ({ timeMs }, at) => Math.abs(timeMs - next.timeMs - at * frameMsOf(next)) > HOLE_MS,
    )
    if (hole > 0) return chunk.slice(0, hole)
    return chunk.length === count ? chunk : []
  }

  private decoded(chunk: SoundChunk | null): void {
    if (chunk === null) {
      this.failures += 1
      this.restsUntil = this.input.now() + REST_MS
      this.cuts()
      // Last: whoever hears it may close this.
      if (this.failures >= BROKEN_MAX) this.is('failed')
      return
    }
    this.failures = 0
    const { context } = this.input
    const moment = this.input.pictureNow()
    if (moment === null || moment.part !== this.series?.part) return
    const place = this.placing.place({
      ...{ startMs: chunk.startMs, durationS: chunk.durationS },
      ...{ nowS: context.currentTime, pictureMs: moment.timeMs },
      leftMs: this.frames.leftMs(moment.part, moment.timeMs) ?? 0,
    })
    if (place === null) {
      // It would be the same one again at once, and without end, where nothing follows it.
      this.restsUntil = this.input.now() + TICK_MS
      return this.cuts()
    }
    if (place.isNewStart) this.leavesOff(place.atS)
    const { series } = this
    if (series === null) return
    const piece = this.piece(chunk, series.bus, place.atS, place.intoS, place.endS)
    this.series = { ...series, pieces: [...series.pieces.slice(1 - PIECES_MAX), piece] }
    this.endsAtS = place.endS
  }

  private piece(
    { buffer, offsetS }: SoundChunk,
    bus: SoundGain,
    atS: number,
    intoS: number,
    endS: number,
  ): SoundPiece {
    const { context } = this.input
    const whole = (seconds: number): number =>
      Math.round(seconds * context.sampleRate) / context.sampleRate
    const piece = context.createBufferSource()
    const level = context.createGain()
    const [fromS, toS] = [whole(atS - FADE_S), whole(endS)]
    level.gain.setValueAtTime(0, fromS)
    level.gain.linearRampToValueAtTime(1, whole(atS))
    level.gain.setValueAtTime(1, whole(endS - FADE_S))
    level.gain.linearRampToValueAtTime(0, toS)
    piece.buffer = buffer
    piece.connect(level)
    level.connect(bus)
    piece.addEventListener('ended', () => {
      piece.disconnect()
      level.disconnect()
    })
    piece.start(fromS, whole(offsetS + intoS - FADE_S), toS - fromS)
    return piece
  }

  /** What was placed until now is over at that moment, and what comes has a gain of its own. */
  private leavesOff(atS: number): void {
    const { series } = this
    if (series === null || series.pieces.length === 0) return
    this.fades(series, atS - FADE_S)
    const bus = this.input.context.createGain()
    bus.connect(this.out)
    this.series = { ...series, bus, pieces: [] }
  }

  private cuts(): void {
    const { series } = this
    this.series = null
    this.placing.breaks()
    if (series !== null) this.fades(series, this.input.context.currentTime)
    this.endsAtS = 0
  }

  private fades({ bus, pieces }: Series, fromS: number): void {
    bus.gain.setValueAtTime(1, fromS)
    bus.gain.linearRampToValueAtTime(0, fromS + FADE_S)
    for (const piece of pieces) piece.stop(fromS + FADE_S)
    // The last one is over already, and says it no more.
    if (this.endsAtS <= this.input.context.currentTime) return bus.disconnect()
    pieces.at(-1)?.addEventListener('ended', () => bus.disconnect())
  }

  /** How long the picture did not move. */
  private stoodMs(moment: PictureMoment): number {
    const { picture } = this
    if (picture?.moment.part !== moment.part) this.placing.forgets()
    if (picture?.moment.part !== moment.part || picture.moment.timeMs !== moment.timeMs) {
      this.picture = { moment, since: this.input.now() }
      return 0
    }
    return this.input.now() - picture.since
  }

  private hears(): void {
    if (this.endsAtS > this.input.context.currentTime) return this.is('sounding')
    if (this.told !== 'failed') this.is(this.isLate ? 'late' : 'waiting')
  }

  private get isLate(): boolean {
    const { picture } = this
    if (picture === null) return false
    const { part, timeMs } = picture.moment
    const last = this.frames.newest(part)
    return last !== undefined && timeMs - last.timeMs > BEHIND_MAX_MS
  }

  private is(state: TapState): void {
    if (state === this.told) return
    this.told = state
    this.input.changed()
  }
}
