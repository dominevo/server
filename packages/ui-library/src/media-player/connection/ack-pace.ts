/** When a picture is confirmed: often enough for the hub to steer by, seldom enough to cost nothing. */
export const ACK_EVERY_MS = 250
export const ACK_EVERY_BYTES: number = 256 * 1024

/**
 * Asked for every whole picture, from the message handler: a timer of a page in the background would
 * confirm late, and the hub would drop pictures that are here.
 */
export class AckPace {
  private lastAt: number | null = null
  private bytes = 0

  isDue(now: number, size: number): boolean {
    this.bytes += size
    const due =
      this.lastAt === null || now - this.lastAt >= ACK_EVERY_MS || this.bytes >= ACK_EVERY_BYTES
    if (!due) return false
    this.lastAt = now
    this.bytes = 0
    return true
  }
}
