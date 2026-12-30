import type { IScopedLogger } from '@dominevo/types'
import type { AudioChildSpawn } from '../aac/aac-encoder-child.js'
import { isPlainAacLc } from '../aac/audio-config.js'
import type { SessionClock } from '../media-session/session-clock.js'
import type {
  SoundPacket,
  SoundPresence,
  SoundTap,
  TappableSound,
} from '../stream-broker/sound-tap.js'
import { PlainSound } from './plain-sound.js'
import { SharedEncoder } from './shared-encoder.js'
import { SoundClock } from './sound-clock.js'
import type { SilenceReason, SoundFrame, SoundListener, SoundListening } from './sound-frame.js'

/** What a view that opens may still start with. */
const HELD_MAX_MS = 10_000
const HELD_MAX_BYTES = 256 * 1024
/** A source that was heard is silent after this... */
const SILENT_AFTER_MS = 3_000
/** ...and one that was only just asked for, dialled perhaps, after this. */
const FIRST_FRAME_MAX_MS = 10_000
const LOOK_EVERY_MS = 1_000
const ASK_AGAIN_MS = 5_000
/** A source prepared for a listener that left before it was there: another one may be on its way to it. */
const LET_GO_AFTER_MS = 5_000

export interface CameraSoundsDeps {
  readonly logger: IScopedLogger
  readonly spawn: AudioChildSpawn
  /** The ffmpeg of this node, `null` when it has none. */
  readonly ffmpegPath: () => string | null
  readonly clock: SessionClock
  /** The broker of a stream, made if there is none; `null` when there cannot be one. */
  readonly brokerOf: (deviceId: number, camStreamId: string) => Promise<TappableSound | null>
  /** A broker that was asked for is not used after all. */
  readonly letGo: (deviceId: number, camStreamId: string) => void
}

interface Listener {
  readonly camStreamId: string
  readonly told: SoundListener
}

/** The source that is asked, or is being asked. */
interface Asked {
  readonly camStreamId: string
  /** Another stream of the camera hands the moments over again that the one before it had. */
  readonly afterMs: number
  tap: SoundTap | null
  broker: TappableSound | null
}

const REASON_OF: Readonly<Record<SoundPresence, SilenceReason | null>> = {
  available: null,
  unknown: null,
  'no-track': 'no-track',
  'unsupported-codec': 'unsupported-codec',
}

/**
 * The sound of ONE camera while somebody listens (planning#1368): what the camera sends as AAC goes
 * through as it is, anything else through one encoder, whoever listens and on whatever quality.
 * AAC beyond LC goes through too, and is encoded again only while somebody takes plain AAC only.
 *
 * It listens to the stream of its first listener. When nobody who asked for that stream is left, it
 * goes over to one that somebody still has, so that no stream is kept only for its sound.
 */
export class CameraSound {
  private listeners: readonly Listener[] = []
  private asked: Asked | null = null
  private clock = new SoundClock()
  private readonly encoder: SharedEncoder
  /** For the listeners that take plain AAC, while the camera's own is more than that. */
  private plain: PlainSound | null = null
  /** Why those hear nothing: said to whoever joins them. */
  private plainSilence: SilenceReason | null = null
  /** The newest AAC of the camera was beyond LC. */
  private isBeyondLc = false
  private held: readonly SoundFrame[] = []
  private heldBytes = 0
  /** When the newest packet came. */
  private newestAt = -Infinity
  private silence: SilenceReason | null = null
  /** When there was a frame, or the source was asked for one. */
  private heardAt = 0
  private wasHeard = false
  private cancelLook: (() => void) | null = null
  private settleReady: () => void = () => {}
  private readonly ready: Promise<void>

  constructor(
    private readonly deviceId: number,
    private readonly deps: CameraSoundsDeps,
    private readonly onOver: () => void,
  ) {
    this.ready = new Promise((resolve) => {
      this.settleReady = resolve
    })
    this.encoder = new SharedEncoder({
      ...this.encoding(),
      onFrame: (frame) => this.hand(frame),
      onFailed: () => this.fallSilent('failed'),
    })
  }

  private encoding() {
    const { deviceId, deps } = this
    const { logger, spawn, ffmpegPath, clock } = deps
    return { deviceId, logger, spawn, ffmpegPath, now: () => clock.now() }
  }

  listen(camStreamId: string, told: SoundListener): SoundListening {
    const listener = { camStreamId, told }
    const isFirst = this.listeners.length === 0
    this.listeners = [...this.listeners, listener]
    if (isFirst) {
      this.ask(camStreamId)
      this.look()
    } else {
      const silence = this.silence ?? (told.plainAac === true ? this.plainSilence : null)
      if (silence !== null) told.onSilence(silence)
    }
    return {
      ready: this.ready,
      held: () => (told.plainAac === true && this.isBeyondLc ? [] : this.held),
      close: () => this.leave(listener),
    }
  }

  private leave(listener: Listener): void {
    if (!this.listeners.includes(listener)) return
    this.listeners = this.listeners.filter((other) => other !== listener)
    const [next] = this.listeners
    if (next === undefined) return this.end()
    if (!this.listeners.some((other) => other.told.plainAac === true)) this.stopPlain()
    const { asked } = this
    if (asked === null) return
    if (this.listeners.some(({ camStreamId }) => camStreamId === asked.camStreamId)) return
    this.ask(next.camStreamId)
  }

  private end(): void {
    this.cancelLook?.()
    this.asked?.tap?.close()
    this.asked = null
    this.stopPlain()
    this.encoder.stop()
    this.settleReady()
    this.onOver()
  }

  /** The tap there is stays until the other one is there. */
  private ask(camStreamId: string): void {
    const before = this.asked
    const asked: Asked = { camStreamId, afterMs: this.newestAt, tap: null, broker: null }
    this.asked = asked
    // It hangs on the broker that was asked before: the first packet of this one makes it anew.
    this.stopPlain()
    this.heardAt = this.deps.clock.now()
    void this.tap(asked).then(() => {
      before?.tap?.close()
      this.settleReady()
    })
  }

  private async tap(asked: Asked): Promise<void> {
    const { deviceId } = this
    const { brokerOf, letGo, logger, clock } = this.deps
    const { camStreamId } = asked
    const isAsked = (): boolean => this.asked === asked
    try {
      const broker = await brokerOf(deviceId, camStreamId)
      if (!isAsked() || broker === null) {
        clock.after(LET_GO_AFTER_MS, () => letGo(deviceId, camStreamId))
        if (isAsked()) this.sourceGone('there is no source')
        return
      }
      asked.broker = broker
      const tap = broker.tapSound({
        onPacket: (packet) => {
          if (isAsked() && packet.arrivedAtMs > asked.afterMs) this.take(packet)
        },
        onPresence: (presence) => {
          const reason = REASON_OF[presence]
          if (isAsked() && reason !== null) this.fallSilent(reason)
          if (isAsked() && reason === null) this.heardAt = clock.now()
        },
        onEnded: () => {
          if (!isAsked()) return
          // Who asked for this stream may leave at this, and the sound move on.
          for (const { camStreamId: theirs, told } of this.listeners) {
            if (theirs === camStreamId) told.onLost?.('the source ended')
          }
          if (isAsked()) this.sourceGone('the source ended')
        },
      })
      // A listener may have been told something that made it leave.
      if (isAsked()) asked.tap = tap
      else tap.close()
    } catch (err) {
      logger.warn('camera sound: the source could not be asked', {
        tags: { deviceId },
        meta: { camStreamId, error: err instanceof Error ? err.message : String(err) },
      })
      if (isAsked()) this.sourceGone('it could not be asked')
    }
  }

  /** Asked again for as long as somebody listens. */
  private sourceGone(detail: string): void {
    const gone = this.asked
    this.deps.logger.debug('camera sound: no source', {
      tags: { deviceId: this.deviceId },
      meta: { detail },
    })
    this.fallSilent('failed')
    this.deps.clock.after(ASK_AGAIN_MS, () => {
      if (gone !== null && this.asked === gone) this.ask(gone.camStreamId)
    })
  }

  private take(packet: SoundPacket): void {
    this.newestAt = Math.max(this.newestAt, packet.arrivedAtMs)
    const heardAtMs = this.clock.place(packet.durationMs, packet.arrivedAtMs)
    if (packet.kind === 'pcm') {
      // The source changed to another codec: one encoder serves everybody.
      this.isBeyondLc = false
      this.stopPlain()
      this.encoder.feed(packet, heardAtMs)
      return
    }
    this.encoder.stop()
    const { data, config, durationMs } = packet
    this.isBeyondLc = !isPlainAacLc(config)
    if (this.isBeyondLc) this.startPlain()
    else this.stopPlain()
    this.hand({ data, config, heardAtMs, durationMs }, this.isBeyondLc ? 'own' : 'all')
  }

  private startPlain(): void {
    const { asked } = this
    if (this.plain !== null || asked === null || asked.broker === null) return
    if (!this.listeners.some(({ told }) => told.plainAac === true)) return
    const plain: PlainSound = new PlainSound({
      ...this.encoding(),
      broker: asked.broker,
      afterMs: asked.afterMs,
      onFrame: (frame) => {
        if (this.plain === plain) this.hand(frame, 'plain')
      },
      onFailed: () => this.tellPlain('failed'),
      onPresence: (presence) => {
        const reason = REASON_OF[presence]
        if (reason !== null) this.tellPlain(reason)
      },
    })
    this.plain = plain
    plain.start()
  }

  private stopPlain(): void {
    this.plain?.stop()
    this.plain = null
    this.plainSilence = null
  }

  private tellPlain(reason: SilenceReason): void {
    if (this.plainSilence === reason) return
    this.plainSilence = reason
    for (const { told } of this.listeners) if (told.plainAac === true) told.onSilence(reason)
  }

  /** `own`: what the camera sends beyond LC; `plain`: the same moment encoded again. */
  private hand(frame: SoundFrame, to: 'all' | 'own' | 'plain' = 'all'): void {
    this.heardAt = this.deps.clock.now()
    this.wasHeard = true
    this.silence = null
    if (to === 'plain') this.plainSilence = null
    else this.hold(frame)
    for (const { told } of this.listeners) {
      if (to === 'all' || (told.plainAac === true) === (to === 'plain')) told.onFrame(frame)
    }
  }

  private hold(frame: SoundFrame): void {
    const from = frame.heardAtMs - HELD_MAX_MS
    let bytes = this.heldBytes + frame.data.byteLength
    let first = 0
    for (const old of this.held) {
      if (old.heardAtMs >= from && bytes <= HELD_MAX_BYTES) break
      bytes -= old.data.byteLength
      first += 1
    }
    this.held = [...this.held.slice(first), frame]
    this.heldBytes = bytes
  }

  private fallSilent(reason: SilenceReason): void {
    if (this.silence === reason) return
    this.silence = reason
    for (const { told } of this.listeners) told.onSilence(reason)
  }

  private look(): void {
    this.cancelLook = this.deps.clock.after(LOOK_EVERY_MS, () => {
      this.look()
      const quietMs = this.deps.clock.now() - this.heardAt
      const isSilent = quietMs > (this.wasHeard ? SILENT_AFTER_MS : FIRST_FRAME_MAX_MS)
      if (isSilent && this.silence === null) this.fallSilent('failed')
    })
  }
}
