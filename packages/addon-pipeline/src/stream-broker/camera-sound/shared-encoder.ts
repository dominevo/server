import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import {
  type AacEncoderChild,
  type AudioChildSpawn,
  buildAacEncoderArgs,
  type EncoderInput,
  LIVE_AAC_RATE,
  startAacEncoderChild,
} from '../aac/aac-encoder-child.js'
import { AdtsReader } from '../aac/adts-reader.js'
import { aacLcConfig } from '../aac/audio-config.js'
import { OggOpusWriter } from '../aac/ogg-opus.js'
import type { SoundPacket } from '../stream-broker/sound-tap.js'
import { ENCODED_FRAME_MS, EncoderTimeline } from './encoder-timeline.js'
import type { SoundFrame } from './sound-frame.js'

const ENCODED = aacLcConfig({ sampleRate: LIVE_AAC_RATE, channels: 1 })
const RESTART_AFTER_MS = 5_000
/** One that lived this long did not fail at the start. */
const LIVED_MS = 60_000
const FAILURES_MAX = 3
const DROP_LINE_EVERY_MS = 10_000

export interface SharedEncoderDeps {
  readonly deviceId: number
  readonly logger: IScopedLogger
  readonly spawn: AudioChildSpawn
  /** The ffmpeg of this node, `null` when it has none. */
  readonly ffmpegPath: () => string | null
  readonly now: () => number
  readonly onFrame: (frame: SoundFrame) => void
  readonly onFailed: () => void
}

interface Running {
  readonly child: AacEncoderChild
  readonly input: EncoderInput
  readonly timeline: EncoderTimeline
  /** For Opus packets: ffmpeg takes them from a pipe in this form only. */
  readonly ogg: OggOpusWriter | null
}

/** What the encoder is fed: samples, or packets of Opus. */
export type EncoderFeed = Pick<
  Extract<SoundPacket, { kind: 'pcm' }>,
  'data' | 'input' | 'durationMs'
>

const isSameInput = (a: EncoderInput, b: EncoderInput): boolean =>
  a.encoding === b.encoding && a.sampleRate === b.sampleRate && a.channels === b.channels

/** The one encoder of a camera, or of a recording that is shown. It starts with the first packet and ends with {@link stop}. */
export class SharedEncoder {
  private running: Running | null = null
  private failures = 0
  private mayStartAt = -Infinity
  private left = 0
  private leftToldAt = -Infinity

  constructor(private readonly deps: SharedEncoderDeps) {}

  /**
   * @param heardAtMs when the first sample of the packet was heard.
   * @returns `false`: the encoder does not run or does not keep up, and the packet is left out.
   */
  feed({ data, input, durationMs }: EncoderFeed, heardAtMs: number): boolean {
    if (this.running !== null && !isSameInput(this.running.input, input)) this.stop()
    const running = this.running ?? this.start(input)
    if (running === null) return false
    const isTaken = running.child.write(running.ogg?.take(data) ?? data)
    if (isTaken) running.timeline.fed(durationMs, heardAtMs)
    else this.leftOut()
    return isTaken
  }

  stop(): void {
    const { running } = this
    this.running = null
    running?.child.stop()
  }

  private start(input: EncoderInput): Running | null {
    const { deviceId, logger, now, spawn } = this.deps
    const startedAt = now()
    if (this.failures >= FAILURES_MAX || startedAt < this.mayStartAt) return null
    const binary = this.deps.ffmpegPath()
    if (binary === null) {
      this.failed('no pinned ffmpeg on this node')
      return null
    }
    const reader = new AdtsReader()
    const timeline = new EncoderTimeline()
    const isCurrent = (): boolean => this.running?.timeline === timeline
    const died = (detail: Readonly<Record<string, unknown>>): void => {
      if (!isCurrent()) return
      const { child } = this.running ?? {}
      this.running = null
      child?.stop()
      if (now() - startedAt > LIVED_MS) this.failures = 0
      this.failed('the encoder died', detail)
    }
    try {
      const child = startAacEncoderChild({
        spawn,
        binary,
        args: buildAacEncoderArgs(input, true),
        onBytes: (bytes) => {
          for (const { raw } of reader.push(bytes)) {
            const heardAtMs = isCurrent() ? timeline.frame() : null
            if (heardAtMs === null || ENCODED === null) continue
            this.deps.onFrame({
              data: raw,
              config: ENCODED,
              heardAtMs,
              durationMs: ENCODED_FRAME_MS,
            })
          }
        },
        onError: (error) => died({ error }),
        onExit: ({ code, signal, stderrTail }) => died({ code, signal, stderrTail }),
      })
      const ogg = input.encoding === 'ogg' ? new OggOpusWriter(input.channels) : null
      this.running = { child, input, timeline, ogg }
    } catch (err) {
      this.failed('the encoder could not be started', { error: errMsg(err) })
      return null
    }
    logger.info('camera sound: encoder started', { tags: { deviceId }, meta: { ...input } })
    return this.running
  }

  private failed(what: string, detail: Readonly<Record<string, unknown>> = {}): void {
    this.failures += 1
    this.mayStartAt = this.deps.now() + RESTART_AFTER_MS
    const goesOn = this.failures < FAILURES_MAX
    this.deps.logger.warn(`camera sound: ${what}`, {
      tags: { deviceId: this.deps.deviceId },
      meta: { ...detail, failures: this.failures, startsAgain: goesOn },
    })
    this.deps.onFailed()
  }

  private leftOut(): void {
    const { deviceId, logger, now } = this.deps
    this.left += 1
    if (now() - this.leftToldAt < DROP_LINE_EVERY_MS) return
    this.leftToldAt = now()
    logger.warn('camera sound: the encoder does not keep up, sound is left out', {
      tags: { deviceId },
      meta: { packets: this.left },
    })
  }
}
