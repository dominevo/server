import { randomBytes } from 'node:crypto'

/** The longest a parked full notification waits for its phone, whatever the push's own expiry. */
export const MORE_MAX_TTL_MS = 15 * 60_000
/** Parked entries kept at once; the oldest goes first. */
export const MORE_MAX_ENTRIES = 500
/** Served refs remembered, only so a second GET can say "already served" in the log. */
const MORE_SERVED_MEMORY = 1000
const REF_BYTES = 16

/** A random 128-bit capability, base64url. */
export function newMoreRef(): string {
  return randomBytes(REF_BYTES).toString('base64url')
}

export type MoreMissReason = 'unknown' | 'expired' | 'already-served'

export type MoreTake =
  | { readonly kind: 'hit'; readonly deviceId: number; readonly sealed: string }
  | {
      readonly kind: 'miss'
      readonly reason: MoreMissReason
      readonly deviceId?: number
    }

interface MoreEntry {
  readonly deviceId: number
  readonly sealed: string
  readonly expiresAt: number
}

/**
 * The full notification of a push that had to be trimmed to fit the relay budget, sealed for its
 * phone and parked in memory until that phone fetches it once. The ref is the capability: the
 * body is ciphertext only that phone can open. A restart forgets everything, which a phone
 * reads as "not found" and answers by showing the trimmed push.
 */
export class MoreStore {
  private readonly entries = new Map<string, MoreEntry>()
  private readonly served = new Set<string>()

  constructor(private readonly now: () => number) {}

  /** Park `sealed` under `ref` for at most the notification's remaining life, capped. */
  park(ref: string, input: { deviceId: number; sealed: string; expiresAtMs: number }): void {
    const at = this.now()
    this.purge(at)
    const expiresAt = Math.min(input.expiresAtMs, at + MORE_MAX_TTL_MS)
    this.entries.set(ref, {
      deviceId: input.deviceId,
      sealed: input.sealed,
      expiresAt,
    })
    while (this.entries.size > MORE_MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }

  /** The entry once; it is gone after the first answer, hit or expired. */
  take(ref: string): MoreTake {
    const entry = this.entries.get(ref)
    if (entry === undefined) {
      return {
        kind: 'miss',
        reason: this.served.has(ref) ? 'already-served' : 'unknown',
      }
    }
    this.entries.delete(ref)
    if (entry.expiresAt <= this.now())
      return { kind: 'miss', reason: 'expired', deviceId: entry.deviceId }
    this.remember(ref)
    return { kind: 'hit', deviceId: entry.deviceId, sealed: entry.sealed }
  }

  size(): number {
    return this.entries.size
  }

  private purge(at: number): void {
    for (const [ref, entry] of this.entries) {
      if (entry.expiresAt <= at) this.entries.delete(ref)
    }
  }

  private remember(ref: string): void {
    this.served.add(ref)
    if (this.served.size > MORE_SERVED_MEMORY) {
      const oldest = this.served.values().next().value
      if (oldest !== undefined) this.served.delete(oldest)
    }
  }
}
