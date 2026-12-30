import type { MediaAccept } from '@dominevo/types'
import { RecordedCodecs } from '../media-recorded/recorded-codecs.js'
import { SoundReader } from '../media-recorded/sound-reader.js'
import {
  type ClipInfo,
  numbered,
  type OpenRefusal,
  type RecordedCommand,
} from '../media-session/index.js'
import {
  type ClipAudioReport,
  type ClipStreamDialAnswer,
  type ClipStreamOpener,
  type ClipStreamPlayback,
  createClipStreamFeeder,
} from '../recorded/clip-stream-feeder.js'
import { clampPlaybackRate } from '../recorded/control-protocol.js'
import type { FeederStateTransition, PlacedUnit } from '../recorded/recorded-feeder.js'
import { refusalOf, silenceOf } from './clip-refusals.js'
import { type ClipWay, type ClipWayDeps, isProfile } from './clip-way.js'
import { CLIP_STEPS_MAX } from './limits.js'
import { withLoggedId } from './logged-id.js'

export type DialedClip = Extract<ClipStreamDialAnswer, { kind: 'dialed' }>

export interface StreamedClipDeps extends ClipWayDeps {
  readonly dialed: DialedClip
  readonly open: ClipStreamOpener
  /** One line per stream, when its first picture is there. */
  readonly onShown: (atMs: number) => void
  /** It does not open: one line, and the answer. */
  readonly onRefused: (refusal: OpenRefusal, detail: string) => void
}

/** What waits for the picture of the position that is looked for. */
interface Waiting {
  readonly steps: number
  /** The number of the newest speed or `resume`. */
  readonly rateCmd: number | undefined
}

const NOTHING: Waiting = { steps: 0, rateCmd: undefined }
const REFUSED = 'refused:'

/**
 * A clip that its provider streams (planning#1368), through the feeder of the WebRTC view. It goes
 * forward, and back only as far as the feeder keeps: what it cannot do is said before it is tried. A
 * change of position or speed is a new run from a keyframe, with the number of its command.
 */
export class StreamedClip implements ClipWay {
  private readonly feeder: ClipStreamPlayback
  private readonly codecs: RecordedCodecs
  private readonly sound: SoundReader
  private info: ClipInfo = { durationMs: null, audio: false, audioReason: null, incomplete: null }
  private report: ClipAudioReport | null = null
  /** The number that the next run answers. */
  private runCmd: number | undefined
  /** The position that was asked for last has no picture yet. */
  private isLooking = true
  private waiting = NOTHING
  private isPaused = false
  private isStopped = false
  private speed = 1
  /** What the feeder has, 0 while it stands still. */
  private rateNow = 1
  private positionMs = 0
  private lastEpochMs = -Infinity
  private isShown = false
  private isOver = false
  /** Its pictures cannot be played by this device: none leaves. */
  private isBlocked = false
  private closed = false
  private pictures = 0
  /** Packets of sound that the stream brought. */
  private soundCame = 0

  constructor(private readonly deps: StreamedClipDeps) {
    const { input, dialed, open, profile, sound, readerLog, connectionId } = deps
    const { deviceId, stream, clip, events, accept } = input
    this.codecs = new RecordedCodecs(accept)
    this.sound = new SoundReader(
      {
        ...{ deviceId, ...sound },
        onFrame: (frame) => events.sound(frame),
        onSilence: (reason) => events.silence(reason),
      },
      input.sound,
    )
    this.feeder = createClipStreamFeeder({
      handle: { deviceId, clipId: clip.clipId, provider: clip.provider, profile },
      dial: () => Promise.resolve(dialed),
      open,
      audio: 'opus',
      sink: {
        pushAccessUnit: () => {},
        pushPlacedUnit: (unit) => this.unit(unit),
        pushPlacedSound: (placed) => {
          if (!this.closed && !this.isBlocked) this.sound.take(placed)
        },
        ready: () => (this.closed ? null : events.ready()),
      },
      onState: (transition) => this.state(transition),
      onPosition: () => {},
      onAudio: (report) => this.heard(report),
      onLog: (message, data) =>
        readerLog.info(message, {
          tags: { deviceId },
          meta: { connectionId, stream, ...withLoggedId(clip.clipId, data) },
        }),
      now: () => performance.now(),
    })
  }

  get hasSound(): boolean {
    return this.report === null || this.info.audio
  }

  open(atMs: number, cmd?: number): void {
    void this.feeder.durationMs().then((ms) => {
      const durationMs = ms === null ? null : Math.round(ms)
      if (durationMs !== null && durationMs > 0) this.know({ durationMs })
    })
    void this.feeder.incomplete().then((report) => {
      if (report !== null) this.know({ incomplete: report.code })
    })
    this.hearSpeed()
    this.goTo(atMs, cmd)
  }

  cannot(command: RecordedCommand): string | null {
    if (this.isOver) return command.t === 'pause' ? null : 'the clip is over'
    switch (command.t) {
      case 'seek':
      case 'scrubCommit':
        return this.reaches(command.atMs)
      case 'setRate':
        return clampPlaybackRate(command.rate) === command.rate && command.rate > 0
          ? null
          : `a clip does not play at ${String(command.rate)}x`
      case 'step':
        return command.dir === 1 ? null : 'a streamed clip does not go back by a picture'
      case 'scrubStart':
      case 'scrubTo':
        return 'a streamed clip cannot be dragged'
      default:
        return null
    }
  }

  command(command: RecordedCommand): void {
    if (this.isOver || this.isBlocked) return
    switch (command.t) {
      case 'seek':
      case 'scrubCommit':
        return this.goTo(command.atMs, command.cmd)
      case 'setRate':
        this.speed = command.rate
        return this.applyRate(command.cmd)
      case 'pause':
        if (this.isPaused) return
        this.isPaused = true
        return this.applyRate(undefined)
      case 'resume':
        // It runs, or will once the picture is there: a page may say it once more than it has to.
        if (!this.isPaused && !this.isStopped) return
        this.isPaused = false
        this.isStopped = false
        return this.applyRate(command.cmd)
      case 'step':
        return this.step(command.cmd)
      default:
        return
    }
  }

  answered(accept: MediaAccept): void {
    this.codecs.answered(accept)
  }

  setSound(on: boolean): void {
    this.sound.set(on)
  }

  /** There are no positions of a finger. */
  settled(): void {}

  stop(): void {
    this.isPaused = false
    this.isStopped = true
    this.waiting = NOTHING
    this.runCmd = undefined
    this.setRateNow(0)
  }

  close(): Readonly<Record<string, unknown>> {
    if (!this.closed) this.countSound()
    this.closed = true
    this.sound.close()
    this.feeder.dispose()
    const { pictures, soundCame: came, sound } = this
    const { durationMs } = this.info
    return {
      clip: { way: 'stream', pictures, durationMs, sound: { came, leftOut: sound.leftOut.facts } },
    }
  }

  /** Before the feeder is let go: what it had of the sound, and what did not go on to the encoder. */
  private countSound(): void {
    const { arrived, leftOut } = this.feeder.soundTally()
    this.soundCame += arrived
    this.sound.leftOut.addAll(leftOut)
  }

  // ── Position and speed ────────────────────────────────────────────────────

  private reaches(atMs: number): string | null {
    const from = this.feeder.reachesBackToMs()
    if (from === null || atMs >= from) return null
    return `a streamed clip goes back to ${String(Math.round(from))} ms now`
  }

  private goTo(atMs: number, cmd: number | undefined): void {
    // A speed that waits is answered after this position, with its own number.
    this.waiting = { ...this.waiting, steps: 0 }
    this.runCmd = cmd
    this.isLooking = true
    this.isStopped = false
    this.hearSpeed()
    void this.feeder.seek(atMs)
  }

  private step(cmd: number | undefined): void {
    this.isPaused = true
    if (this.isStopped) this.goTo(this.positionMs, cmd)
    this.applyRate(undefined)
    if (!this.isLooking) return this.feeder.stepFrame(1)
    const steps = Math.min(CLIP_STEPS_MAX, this.waiting.steps + 1)
    this.waiting = { ...this.waiting, steps }
  }

  /** To stand still is done at once; to move begins a run, and waits for one that is on its way. */
  private applyRate(cmd: number | undefined): void {
    const rate = this.isPaused ? 0 : this.speed
    if (this.isStopped) return this.deps.input.events.state('paused')
    if (rate === this.rateNow) {
      this.waiting = { ...this.waiting, rateCmd: undefined }
      return
    }
    if (rate !== 0 && this.isLooking) {
      this.waiting = { ...this.waiting, rateCmd: cmd }
      return
    }
    if (rate !== 0) {
      this.runCmd = cmd
      this.isLooking = true
    }
    this.waiting = { ...this.waiting, rateCmd: undefined }
    this.setRateNow(rate)
  }

  private setRateNow(rate: number): void {
    if (rate === this.rateNow) return
    this.rateNow = rate
    this.hearSpeed()
    this.feeder.setRate(rate)
  }

  private hearSpeed(): void {
    this.sound.plays(!this.isStopped && !this.isOver && this.rateNow === 1)
  }

  // ── What the feeder says ──────────────────────────────────────────────────

  private unit({ data, codec: name, keyframe, epochMs, rate, role, cut }: PlacedUnit): void {
    if (this.closed || this.isBlocked || role === 'travel') return
    const codec = name === 'H264' ? 'h264' : 'h265'
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    // Pictures that are not in the order they are shown in cannot be placed one after the other.
    const isReordered = cut === null && !keyframe && epochMs < this.lastEpochMs
    const refusal = isReordered
      ? ({ reason: 'codec-unsupported', codec } as const)
      : keyframe
        ? this.codecs.judge(bytes, codec)
        : null
    this.lastEpochMs = epochMs
    if (refusal !== null) {
      return this.block({ ...refusal, fallback: false }, 'the device cannot play this clip')
    }
    if (role !== 'prime') this.positionMs = epochMs
    if (role !== 'prime' || cut !== null) this.sound.picture(epochMs, cut !== null)
    this.pictures += 1
    this.show(epochMs)
    const answers = cut === null ? {} : numbered(this.runCmd)
    if (cut !== null) this.runCmd = undefined
    this.deps.input.events.unit({
      ...{ data: bytes, codec, keyframe, epochMs, role },
      rate: rate === 0 ? this.speed : rate,
      begins: cut === null ? null : 'now',
      ...answers,
    })
  }

  private show(atMs: number): void {
    if (this.isShown) return
    this.isShown = true
    const { input, dialed, onShown } = this.deps
    const served = isProfile(dialed.served) ? dialed.served : null
    input.events.served({ served, codecPath: 'as-is', reduced: null })
    onShown(atMs)
  }

  private state({ to, reason }: FeederStateTransition): void {
    if (this.closed || this.isBlocked) return
    const { events } = this.deps.input
    switch (to) {
      case 'loading':
        return events.state('loading')
      case 'playing':
      case 'paused':
        events.state(to)
        if (reason !== 'set-rate-zero') this.landed()
        return
      case 'ended':
        return this.ended()
      case 'error':
        return this.failed(reason)
      default:
        return
    }
  }

  private landed(): void {
    const { waiting } = this
    this.isLooking = false
    this.waiting = NOTHING
    this.applyRate(waiting.rateCmd)
    for (let left = waiting.steps; left > 0; left -= 1) this.feeder.stepFrame(1)
  }

  private ended(): void {
    this.isOver = true
    this.hearSpeed()
    if (!this.isShown) {
      return this.deps.onRefused(refusalOf('stream-empty'), 'the clip has no pictures')
    }
    this.deps.input.events.ended(this.runCmd)
  }

  private failed(reason: string): void {
    this.isOver = true
    this.hearSpeed()
    if (this.isShown) return this.lost('source-lost', reason)
    const code = reason.startsWith(REFUSED) ? reason.slice(REFUSED.length) : reason
    this.deps.onRefused(refusalOf(code), reason)
  }

  /** After the feeder is done with this picture: what follows closes it. */
  private block(refusal: OpenRefusal, detail: string): void {
    this.isBlocked = true
    this.isOver = true
    this.hearSpeed()
    queueMicrotask(() => {
      if (this.closed) return
      this.feeder.dispose()
      if (!this.isShown) return this.deps.onRefused(refusal, detail)
      this.lost('failed', detail)
    })
  }

  /** On the way to live pictures the stream does not end with its clip. */
  private lost(reason: 'source-lost' | 'failed', detail: string): void {
    if (!this.isStopped) this.deps.input.events.lost({ reason, detail })
  }

  // ── What is known of it ───────────────────────────────────────────────────

  private heard(report: ClipAudioReport): void {
    this.report = report
    if (this.closed) return
    const isCarried = report.carried || report.reason === 'rate'
    const audio = isCarried && this.deps.sound.ffmpegPath() !== null
    const audioReason = audio ? null : isCarried ? 'failed' : silenceOf(report.reason)
    if (audioReason !== null) this.sound.none(audioReason)
    this.know({ audio, audioReason })
  }

  private know(more: Partial<ClipInfo>): void {
    if (this.closed) return
    this.info = { ...this.info, ...more }
    this.deps.input.events.info(this.info)
  }
}
