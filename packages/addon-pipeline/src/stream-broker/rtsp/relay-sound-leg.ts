import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { PacketAllocator } from '../stream-broker/owned-buffer.js'
import { NativeRtspClient } from './rtsp-client.js'
import type { SdpAudioTrack } from './sdp-parser.js'

export interface RelaySoundLegOptions {
  /** See `RELAY_SOUND_PATH_SUFFIX`. */
  readonly url: string
  readonly deviceId: number | undefined
  readonly logger?: IScopedLogger
  readonly packetAllocator: PacketAllocator
  /** What the camera has, `null` for no sound. Again whenever the pictures began again. */
  readonly onTrack: (track: SdpAudioTrack | null) => void
  readonly onRtp: (packet: Buffer) => void
}

const RETRY_MS = 5_000
/** While somebody wants the sound of a camera that has none: the operator may switch it on. */
const LOOK_AGAIN_MS = 15_000
const DIAL_MAX_MS = 5_000
/** A connection that said nothing for this long is not trusted when the pictures begin again. */
const QUIET_MS = 2_000

interface Dial {
  readonly client: NativeRtspClient
  readonly deadline: ReturnType<typeof setTimeout>
  /** It carries the sound; false when it only asks what there is. */
  readonly carries: boolean
  aliveAtMs: number
}

/**
 * The sound of a camera that lives on another node, on a connection beside the one for its
 * pictures (planning#1368, D1324). Nothing is carried while nobody wants it: what the camera has is
 * asked once, and the connection for the sound is there only while it is wanted.
 */
export class RelaySoundLeg {
  private dial: Dial | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private wanted = false
  private closed = false
  private track: SdpAudioTrack | null = null
  /** The last reason that was logged, so that a retry does not say it again. */
  private refusal: string | null = null

  constructor(private readonly options: RelaySoundLegOptions) {}

  /** The pictures begin, or began again: what the broker knew of the sound went with them. */
  begin(): void {
    if (this.closed) return
    const { dial } = this
    if (dial !== null && performance.now() - dial.aliveAtMs < QUIET_MS) {
      if (this.track !== null) this.options.onTrack(this.track)
      return
    }
    this.connect()
  }

  want(wanted: boolean): void {
    if (this.closed || wanted === this.wanted) return
    this.wanted = wanted
    if (wanted) this.connect()
    else if (this.dial?.carries === true) this.hangUp()
    else this.cancelTimer()
  }

  close(): void {
    this.closed = true
    this.hangUp()
  }

  private connect(): void {
    this.hangUp()
    const carries = this.wanted
    const { url, logger, packetAllocator } = this.options
    const client = new NativeRtspClient(
      {
        url,
        wants: carries ? 'sound' : 'describe',
        connectTimeoutMs: DIAL_MAX_MS,
        ...(logger === undefined ? {} : { logger: logger.child('relay-sound') }),
        packetAllocator,
      },
      {
        onAudioTrack: (track) => {
          if (this.dial?.client === client) this.found(track)
        },
        onAudioRtp: (packet) => {
          const { dial } = this
          if (dial?.client !== client) return
          dial.aliveAtMs = performance.now()
          this.options.onRtp(packet)
        },
        onError: (error) => this.failed(client, error.message),
      },
    )
    // The client itself does not notice a server that hangs up in the middle of the talk.
    const deadline = setTimeout(() => this.failed(client, 'no answer in time'), DIAL_MAX_MS)
    this.dial = { client, deadline, carries, aliveAtMs: performance.now() }
    client.connect().then(
      () => this.answered(client),
      (error: unknown) => this.failed(client, errMsg(error)),
    )
  }

  private found(track: SdpAudioTrack): void {
    this.track = track
    this.refusal = null
    this.options.onTrack(track)
  }

  private answered(client: NativeRtspClient): void {
    if (this.dial?.client !== client) return
    clearTimeout(this.dial.deadline)
    if (this.dial.carries) return
    const track = client.getAudioTrack()
    this.hangUp()
    if (track === null) this.lost('the camera has no sound')
  }

  private failed(client: NativeRtspClient, error: string): void {
    if (this.dial?.client !== client) return
    this.hangUp()
    if (error.endsWith(': 503')) {
      // Not described yet over there. The pictures bring the answer, see `begin`.
      this.again(RETRY_MS)
      return
    }
    this.lost(error)
  }

  private lost(reason: string): void {
    this.track = null
    if (this.refusal !== reason) {
      this.refusal = reason
      const { deviceId, logger } = this.options
      logger?.info('no sound from the node that owns this camera', {
        tags: { deviceId },
        meta: { reason: reasonInWords(reason), wanted: this.wanted },
      })
    }
    this.options.onTrack(null)
    this.again(reason.startsWith('No supported') ? LOOK_AGAIN_MS : RETRY_MS)
  }

  /** Only while it is wanted: otherwise the next pictures or the next listener ask again. */
  private again(afterMs: number): void {
    if (!this.wanted || this.closed) return
    this.cancelTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      this.connect()
    }, afterMs)
    this.timer.unref()
  }

  private hangUp(): void {
    this.cancelTimer()
    const { dial } = this
    if (dial === null) return
    this.dial = null
    clearTimeout(dial.deadline)
    dial.client.destroy()
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}

/** A server that does not know the path takes it for a token it never gave: 404. */
function reasonInWords(reason: string): string {
  if (!reason.endsWith(': 404')) return reason
  return (
    'refused: it runs an older version that does not know /sound-relay (update that node), or it ' +
    'no longer serves this stream'
  )
}
