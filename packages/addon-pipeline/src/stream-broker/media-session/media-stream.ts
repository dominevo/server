import type { HubMessage, MediaReachKind, PageMessage } from '@dominevo/types'

export type AckMessage = Extract<PageMessage, { t: 'ack' }>

/** What a page may ask of a stream it opened. `open`, `close` and `ack` have their own way in. */
export type StreamCommand = Exclude<
  PageMessage,
  { t: 'hello' | 'ping' | 'bye' | 'open' | 'close' | 'ack' }
>

/** An answer repeats the number of its command, when the page gave it one. */
export const numbered = (cmd: number | undefined): { readonly cmd?: number } =>
  cmd === undefined ? {} : { cmd }

/** Why a stream ended by itself. */
export interface StreamEnd {
  readonly reason: Extract<HubMessage, { t: 'ended' }>['reason']
  /** Take the view to the other transport. */
  readonly fallback: boolean
  /** For the log only. */
  readonly detail: string
}

/**
 * One stream of a connection. Live pictures are {@link LiveStream}; a stream that starts in a
 * recording or a clip is another implementation of this, on the same scheduler and ledger.
 */
export interface MediaStream {
  ack(message: AckMessage): void
  /** `false`: this stream does not serve that command, and the page is told so. */
  command(message: StreamCommand): boolean
  /** Something the connection sent has arrived at the other side. */
  arrived?(): void
  /** What it shows now, when that changes: the question its right is judged by. */
  readonly showing?: MediaReachKind
  /** Of live pictures: what the page was told of them last. */
  readonly liveState?: 'loading' | 'live'
  /** What its pictures take of the link, in kbit/s: 0 while nothing is known. */
  needsKbps(): number
  /** Resolves when nothing works for it any more after {@link close}; `null` when nothing does. */
  unfinished?(): Promise<void> | null
  /** What {@link close} would say now, and nothing is freed. Absent: it says nothing before its end. */
  facts?(): Readonly<Record<string, unknown>>
  /** Frees everything. @returns what it did, for its line in the log. */
  close(): Readonly<Record<string, unknown>>
}
