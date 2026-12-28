/** Hands segments to a source buffer, one append at a time, and keeps it from filling up. */
import { joinParts } from '../fmp4/boxes'
import { KEEP_BEHIND_S } from './steering'

export interface Segment {
  /** Set on an initialisation segment: what follows is of this type. */
  readonly mime: string | null
  readonly data: Uint8Array
}

const APPEND_AT_ONCE = 400

const isFull = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'QuotaExceededError'

export interface AppendQueueEvents {
  /** The buffer changed: look where the playhead belongs. */
  changed(): void
  failed(detail: string): void
}

export class AppendQueue {
  private waiting: readonly Segment[] = []
  private buffer: SourceBuffer | null = null
  private mime: string | null = null
  private appended = 0
  private closed = false

  constructor(
    private readonly source: MediaSource,
    private readonly playheadS: () => number,
    private readonly events: AppendQueueEvents,
  ) {}

  push(...segments: readonly Segment[]): void {
    this.waiting = [...this.waiting, ...segments]
    this.pump()
  }

  get ranges(): readonly { readonly start: number; readonly end: number }[] {
    const buffered = this.closed ? undefined : this.buffer?.buffered
    if (buffered === undefined) return []
    return Array.from({ length: buffered.length }, (_, index) => ({
      start: buffered.start(index),
      end: buffered.end(index),
    }))
  }

  /** Everything handed over is in the buffer. */
  get isIdle(): boolean {
    return this.waiting.length === 0 && this.buffer !== null && !this.buffer.updating
  }

  trimBefore(seconds: number): void {
    if (this.buffer === null || this.buffer.updating || this.closed || seconds <= 0) return
    this.buffer.remove(0, seconds)
  }

  close(): void {
    this.closed = true
    this.waiting = []
  }

  pump(): void {
    if (this.closed || this.source.readyState !== 'open' || this.buffer?.updating === true) return
    const [next] = this.waiting
    if (next === undefined) return
    try {
      const buffer = this.bufferFor(next)
      if (buffer === null) return
      const count = this.countAtOnce()
      const batch = this.waiting.slice(0, count)
      buffer.appendBuffer(joinParts(batch.map(({ data }) => data)))
      this.waiting = this.waiting.slice(count)
      this.appended += count
    } catch (error) {
      if (!isFull(error)) return this.events.failed(error instanceof Error ? error.name : 'append')
      this.makeRoom()
    }
  }

  /** `null`: a segment that belongs to nothing yet. */
  private bufferFor({ mime }: Segment): SourceBuffer | null {
    if (this.buffer === null) {
      if (mime === null) return null
      const buffer = this.source.addSourceBuffer(mime)
      buffer.addEventListener('updateend', () => {
        if (this.closed) return
        this.events.changed()
        this.pump()
      })
      buffer.addEventListener('error', () => this.events.failed('append'))
      this.buffer = buffer
    } else if (mime !== null && mime !== this.mime) this.buffer.changeType(mime)
    this.mime = mime ?? this.mime
    return this.buffer
  }

  /**
   * The very first picture goes alone, to be drawn as soon as possible; afterwards whatever has
   * piled up goes together, up to where the type may change.
   */
  private countAtOnce(): number {
    const limit = this.appended === 0 ? 2 : APPEND_AT_ONCE
    const next = this.waiting.findIndex(({ mime }, index) => index > 0 && mime !== null)
    return Math.min(limit, next === -1 ? this.waiting.length : next)
  }

  /** Full: what was watched goes. The append is tried again when it is gone. */
  private makeRoom(): void {
    const start = this.ranges[0]?.start
    const at = this.playheadS()
    const ends = [at - KEEP_BEHIND_S, at - 1].find((end) => start !== undefined && end > start)
    if (this.buffer === null || ends === undefined) return this.events.failed('full')
    this.buffer.remove(0, ends)
  }
}
