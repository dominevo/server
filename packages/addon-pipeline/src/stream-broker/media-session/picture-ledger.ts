/** A picture that left, until the page says it has it. */
interface SentPicture {
  readonly number: number
  readonly countsMs: number
  /** Where the connection stood when its last piece left. */
  readonly position: number
}

const U32 = 0x1_0000_0000

/** Numbers go round at 32 bits: the shorter way round tells which came first. */
export const isUpTo = (number: number, newest: number): boolean =>
  (newest - number + U32) % U32 < U32 / 2

/**
 * The picture time a stream owes its page: accepted and not confirmed, waiting or sent
 * (planning#1368). What the start of a stream sends at once counts for nothing, and a hole left by
 * a drop is in no picture, so neither can make the stream drop again.
 */
export class PictureLedger {
  private sent: readonly SentPicture[] = []
  private waitingMs = 0
  private sentMs = 0

  get unconfirmedMs(): number {
    return this.waitingMs + this.sentMs
  }

  /** Where the connection stood after the newest picture sent; 0 when none is outstanding. */
  get newestPosition(): number {
    return this.sent.at(-1)?.position ?? 0
  }

  accepted(countsMs: number): void {
    this.waitingMs += countsMs
  }

  givenUp(countsMs: number): void {
    this.waitingMs -= countsMs
  }

  left(number: number, countsMs: number, position: number): void {
    this.waitingMs -= countsMs
    this.sentMs += countsMs
    this.sent = [...this.sent, { number, countsMs, position }]
  }

  /** The page has every picture up to this number. */
  confirmed(number: number): void {
    this.keep((picture) => !isUpTo(picture.number, number))
  }

  /** Everything sent is at the other side: not one of them is still owed. */
  allArrived(): void {
    this.keep(() => false)
  }

  private keep(stillOwed: (picture: SentPicture) => boolean): void {
    this.sent = this.sent.filter(stillOwed)
    this.sentMs = this.sent.reduce((sum, picture) => sum + picture.countsMs, 0)
  }
}
