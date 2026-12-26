/** Why bytes from the peer were not taken. `unknown-kind` alone means "skip it": a later version sent it. */
export type MediaRefusalReason =
  | 'unknown-kind'
  | 'unexpected-kind'
  | 'truncated'
  | 'bad-header-length'
  | 'empty'
  | 'too-large'
  | 'too-many-pieces'
  /** For now: the byte limit is reached, and there is room again once something completes. */
  | 'too-much-waiting'
  /** For good: more unfinished messages than a reader follows. Close with `protocol-error`. */
  | 'overrun'
  /** No stream, kind and number to be read, so it may be a piece of anything. Close with `protocol-error`. */
  | 'unreadable'
  /** Of a message that a newer one of its stream and kind has already ended. */
  | 'out-of-order'
  | 'too-many-nals'
  | 'unknown-codec'
  | 'malformed'
  | 'not-a-sequence-set'

export interface MediaRefused {
  readonly ok: false
  readonly reason: MediaRefusalReason
}
export interface MediaTaken<T> {
  readonly ok: true
  readonly value: T
}
/** A decoder never throws on what it was handed: it answers with one of these. */
export type MediaResult<T> = MediaTaken<T> | MediaRefused

export const taken = <T>(value: T): MediaTaken<T> => ({ ok: true, value })
export const refused = (reason: MediaRefusalReason): MediaRefused => ({ ok: false, reason })

/** An encoder is handed our own values: a wrong one is a bug, and it throws. */
export function requireInteger(name: string, value: number, min: number, max: number): number {
  if (Number.isInteger(value) && value >= min && value <= max) return value
  throw new RangeError(`media protocol: ${name} must be an integer from ${min} to ${max}`)
}

export const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
