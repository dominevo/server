/**
 * Cancels that arrived before their run (planning#1520): the run stops when it would start.
 *
 * Kept per person, so the bound is per person: someone who sends cancels for ids that never run
 * pushes out their own oldest, never another person's.
 */
const TTL_MS = 60_000
const MAX_PER_PERSON = 16

export class EarlyCancels {
  private readonly byPerson = new Map<string, Map<string, number>>()

  constructor(private readonly now: () => number) {}

  note(userId: string, requestId: string): void {
    this.prune()
    const mine = this.byPerson.get(userId) ?? new Map<string, number>()
    mine.delete(requestId)
    if (mine.size >= MAX_PER_PERSON) {
      const oldest = mine.keys().next().value
      if (oldest !== undefined) mine.delete(oldest)
    }
    mine.set(requestId, this.now() + TTL_MS)
    this.byPerson.set(userId, mine)
  }

  /** Consume the cancel for a run about to start; `true` = stop it. */
  take(userId: string, requestId: string): boolean {
    this.prune()
    const mine = this.byPerson.get(userId)
    if (mine === undefined) return false
    const had = mine.delete(requestId)
    if (mine.size === 0) this.byPerson.delete(userId)
    return had
  }

  private prune(): void {
    const now = this.now()
    for (const [userId, mine] of this.byPerson) {
      for (const [id, expiresAt] of mine) {
        if (expiresAt <= now) mine.delete(id)
      }
      if (mine.size === 0) this.byPerson.delete(userId)
    }
  }
}
