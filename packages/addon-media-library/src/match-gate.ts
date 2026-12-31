/**
 * Who may still write an item's match: a scan and a person's choice read slowly and write late, and an
 * answer that was overtaken must not be written. One per running addon.
 */
export class MatchGate {
  private clock = 0
  private readonly written = new Map<string, number>()
  private readonly choices = new Map<string, number>()
  private queue: Promise<unknown> = Promise.resolve()

  /** Taken when work starts, to tell later what happened since. */
  ticket(): number {
    this.clock += 1
    return this.clock
  }

  /** One check-and-write at a time. */
  exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run)
    this.queue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  /** The choice asked at `ticket` is stored, and these rows were written for it. */
  noteChoice(itemId: string, ticket: number, rows: readonly string[]): void {
    this.choices.set(itemId, ticket)
    this.noteWritten(rows)
  }

  noteWritten(itemIds: readonly string[]): void {
    const at = this.ticket()
    for (const id of itemIds) this.written.set(id, at)
  }

  /** What was stored for these rows no longer protects them from a scan's answer. */
  release(itemIds: readonly string[]): void {
    for (const id of itemIds) this.written.delete(id)
  }

  /** A choice asked after `ticket` is already stored. */
  choiceAfter(itemId: string, ticket: number): boolean {
    return (this.choices.get(itemId) ?? 0) > ticket
  }

  writtenSince(itemId: string, ticket: number): boolean {
    return (this.written.get(itemId) ?? 0) > ticket
  }
}
