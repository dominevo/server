import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { WATCH_PAIRING_GRANT_PREFIX, WATCH_PAIRING_MAX_LIVE, WATCH_PAIRING_TTL_MS } from '@dominevo/types'

/** What a grant stands for once redeemed. */
export interface PendingWatchPairing {
  readonly pairingId: string
  readonly userId: string
  /** The phone the watch is paired with. */
  readonly phoneId: number
  /** The installation the phone ran as when it asked: a rebound phone voids the grant. */
  readonly installationId: string
  readonly expiresAt: number
}

export interface CreatedWatchPairing {
  readonly pairingId: string
  readonly grant: string
  readonly expiresAt: number
}

function hashOf(grant: string): string {
  return createHash('sha256').update(grant).digest('hex')
}

/**
 * The pending watch pairings (planning#1282), in memory only: a restart drops them, which is
 * the point of a five-minute grant. The grant itself is never kept, only its SHA-256, and a
 * grant is consumed by the first redeem, found or not.
 */
export class WatchPairingStore {
  private readonly byHash = new Map<string, PendingWatchPairing>()

  constructor(private readonly now: () => number = Date.now) {}

  /** A new grant for `userId`, or `null` while the user already holds the maximum live ones. */
  create(input: {
    readonly userId: string
    readonly phoneId: number
    readonly installationId: string
  }): CreatedWatchPairing | null {
    this.sweep()
    const live = [...this.byHash.values()].filter((p) => p.userId === input.userId).length
    if (live >= WATCH_PAIRING_MAX_LIVE) return null
    const grant = `${WATCH_PAIRING_GRANT_PREFIX}${randomBytes(32).toString('base64url')}`
    const pairingId = randomUUID()
    const expiresAt = this.now() + WATCH_PAIRING_TTL_MS
    this.byHash.set(hashOf(grant), {
      pairingId,
      userId: input.userId,
      phoneId: input.phoneId,
      installationId: input.installationId,
      expiresAt,
    })
    return { pairingId, grant, expiresAt }
  }

  /** Atomically take the pairing a grant names; `null` for an unknown, spent or expired grant. */
  consume(grant: string): PendingWatchPairing | null {
    const key = hashOf(grant)
    const found = this.byHash.get(key)
    if (found === undefined) return null
    this.byHash.delete(key)
    return found.expiresAt > this.now() ? found : null
  }

  /** Withdraw one pairing of `userId`; false when it is not theirs or already gone. */
  cancel(userId: string, pairingId: string): boolean {
    for (const [key, pending] of this.byHash) {
      if (pending.pairingId === pairingId && pending.userId === userId) {
        this.byHash.delete(key)
        return true
      }
    }
    return false
  }

  /** Drop every pending grant of one phone (it was removed). Returns how many. */
  cancelForPhone(phoneId: number): number {
    let dropped = 0
    for (const [key, pending] of this.byHash) {
      if (pending.phoneId === phoneId) {
        this.byHash.delete(key)
        dropped += 1
      }
    }
    return dropped
  }

  private sweep(): void {
    const at = this.now()
    for (const [key, pending] of this.byHash) {
      if (pending.expiresAt <= at) this.byHash.delete(key)
    }
  }
}
