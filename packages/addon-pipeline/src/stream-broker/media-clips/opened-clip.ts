import type {
  ClipIncompleteReport,
  ClipStreamConnection,
  ClipStreamDialAnswer,
  ClipStreamHandlers,
  ClipStreamOpener,
} from '../recorded/clip-stream-feeder.js'
import { CLIP_UNASKED_MAX_BYTES } from './limits.js'

export type DialedClip = Extract<ClipStreamDialAnswer, { kind: 'dialed' }>

/** What the provider said of a clip, and where the dial began. */
export interface ClipDialed {
  readonly answer: DialedClip
  /** `null`: the provider does not say. */
  readonly rates: readonly number[] | null
  readonly startMs: number
}

/**
 * The stream of a clip that may change hands once (planning#1751). A page that did not ask its device
 * about the codec is refused, asks, and opens the same clip again: a second dial would cost the camera
 * another session. So the bytes are remembered until a picture is shown, and given to the next one.
 */
export class OpenedClip {
  private chunks: readonly Uint8Array[] | null = []
  private bytes = 0
  private connection: ClipStreamConnection | null = null
  private taker: ClipStreamHandlers | null = null
  private startsAtMs: number | null = null
  private end: { readonly report: ClipIncompleteReport | null } | null = null
  private isKept = false
  private isPaused = false

  constructor(
    readonly dialed: ClipDialed,
    private readonly opener: ClipStreamOpener,
  ) {}

  /** The first call opens the socket, the next one takes over what came of it. */
  readonly open: ClipStreamOpener = async (url, handlers, signal) => {
    this.taker = handlers
    if (this.connection !== null) return this.handOver(this.connection, handlers)
    const opened = await this.opener(
      url,
      {
        onStart: (startsAtMs) => {
          this.startsAtMs = startsAtMs
          this.taker?.onStart?.(startsAtMs)
        },
        onData: (chunk) => this.arrived(chunk),
        onEnd: (report) => {
          this.end = { report }
          this.taker?.onEnd(report)
        },
        onError: (err) => {
          if (this.isKept) this.drop()
          this.taker?.onError(err)
        },
      },
      signal,
    )
    if (opened.kind === 'refused') return opened
    this.connection = opened.connection
    return { kind: 'open', connection: this.lent(opened.connection, handlers) }
  }

  /** A picture is shown: nobody comes for this one again. */
  settled(): void {
    this.chunks = null
  }

  /** @returns whether it is still there to be taken over when its user lets go of it. */
  keep(): boolean {
    this.isKept = this.connection !== null && this.chunks !== null
    return this.isKept
  }

  get isThere(): boolean {
    return this.isKept
  }

  drop(): void {
    this.isKept = false
    this.chunks = null
    this.connection?.destroy()
  }

  private arrived(chunk: Uint8Array): void {
    if (this.chunks !== null) {
      this.bytes += chunk.byteLength
      if (this.bytes <= CLIP_UNASKED_MAX_BYTES || this.isKept) this.chunks = [...this.chunks, chunk]
      else this.chunks = null
      if (this.isKept && this.bytes > CLIP_UNASKED_MAX_BYTES && !this.isPaused) {
        this.isPaused = true
        this.connection?.pause()
      }
    }
    this.taker?.onData(chunk)
  }

  private handOver(
    connection: ClipStreamConnection,
    handlers: ClipStreamHandlers,
  ): Awaited<ReturnType<ClipStreamOpener>> {
    this.isKept = false
    if (this.startsAtMs !== null) handlers.onStart?.(this.startsAtMs)
    for (const chunk of this.chunks ?? []) handlers.onData(chunk)
    if (this.end !== null) handlers.onEnd(this.end.report)
    if (this.isPaused) connection.resume()
    this.isPaused = false
    return { kind: 'open', connection: this.lent(connection, handlers) }
  }

  private lent(connection: ClipStreamConnection, to: ClipStreamHandlers): ClipStreamConnection {
    return {
      pause: () => connection.pause(),
      resume: () => connection.resume(),
      destroy: () => {
        if (this.taker !== to) return
        this.taker = null
        if (!this.isKept) this.drop()
      },
    }
  }
}
