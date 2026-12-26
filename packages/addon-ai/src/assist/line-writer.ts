/**
 * The lines of an answer, on a socket that may be slow or gone.
 *
 * - One object per line, written whole: a line is complete UTF-8 JSON.
 * - `send` resolves when the socket has TAKEN the line (D447). Whoever awaits it reads the model no
 *   faster than the person's connection does.
 * - A socket that takes nothing for `stallMs` is cut: a peer that stopped reading would otherwise
 *   hold the person's place and a model for as long as the connection stays open.
 * - A `ping` after `pingMs` without a line, so a reader can tell a slow model from a dead hub.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { ChatLine } from './chat-contract.js'

/** What is needed of a `ServerResponse`. */
export interface LineSink {
  readonly writableEnded: boolean
  write(line: string): boolean
  end(): unknown
  destroy(): unknown
  once(event: 'drain', listener: () => void): unknown
  off(event: 'drain', listener: () => void): unknown
}

export interface LineWriterOptions {
  readonly logger: IScopedLogger
  readonly pingMs: number
  readonly stallMs: number
  /** The peer was cut: whatever is being written for it must stop. */
  readonly onCut: () => void
}

export class LineWriter {
  private open = true
  private pingTimer: ReturnType<typeof setTimeout> | null = null
  /** The wait for the socket to take what was written; `null` = it has taken everything. */
  private draining: Promise<void> | null = null
  private releaseDrain: (() => void) | null = null

  constructor(
    private readonly sink: LineSink,
    private readonly options: LineWriterOptions,
  ) {}

  async send(line: ChatLine): Promise<void> {
    while (this.draining !== null) await this.draining
    if (!this.open || this.sink.writableEnded) return
    this.write(line)
    if (this.draining !== null) await this.draining
  }

  /** The answer is over. */
  end(): void {
    this.closed()
    if (!this.sink.writableEnded) this.sink.end()
  }

  /** The peer left: nothing more is written, and nobody waits for it. */
  closed(): void {
    this.open = false
    if (this.pingTimer !== null) clearTimeout(this.pingTimer)
    this.pingTimer = null
    this.releaseDrain?.()
  }

  private write(line: ChatLine): void {
    if (this.pingTimer !== null) clearTimeout(this.pingTimer)
    this.pingTimer = null
    if (this.sink.write(`${JSON.stringify(line)}\n`)) this.armPing()
    else this.awaitDrain()
  }

  private armPing(): void {
    this.pingTimer = setTimeout(() => this.write({ type: 'ping' }), this.options.pingMs)
    this.pingTimer.unref?.()
  }

  private awaitDrain(): void {
    this.draining = new Promise<void>((resolve) => {
      const settle = (): void => {
        clearTimeout(stall)
        this.sink.off('drain', drained)
        this.draining = null
        this.releaseDrain = null
        resolve()
      }
      const drained = (): void => {
        settle()
        if (this.open) this.armPing()
      }
      const stall = setTimeout(() => {
        this.options.logger.warn('ai chat: cut a reader that did not take the answer', {
          meta: { stallMs: this.options.stallMs },
        })
        this.closed()
        this.sink.destroy()
        this.options.onCut()
      }, this.options.stallMs)
      stall.unref?.()
      this.releaseDrain = settle
      this.sink.once('drain', drained)
    })
  }
}
