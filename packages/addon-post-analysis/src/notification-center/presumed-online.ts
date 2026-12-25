/**
 * Devices whose "online" is only assumed after a restart (planning#1580).
 *
 * Such a device was announced offline and nobody confirmed its return, so it is
 * not announced back. Some drivers never confirm anything while all is well,
 * though, and a ledger left on "offline" would then swallow the next real
 * outage. So an assumption that stands for {@link PRESUMED_ONLINE_SETTLE_MS}
 * becomes the baseline, without a notification.
 *
 * RAM: a restart starts the count again, which only delays the settling.
 */
export const PRESUMED_ONLINE_SETTLE_MS = 30 * 60_000

export class NcPresumedOnline {
  private readonly since = new Map<number, number>()

  /** A slice said online by assumption. A repeat keeps the running clock. */
  note(deviceId: number, now: number): void {
    if (!this.since.has(deviceId)) this.since.set(deviceId, now)
  }

  /** The driver said something of its own: nothing is assumed any more. */
  clear(deviceId: number): void {
    this.since.delete(deviceId)
  }

  /** The devices whose assumption has stood long enough, each returned once. */
  takeSettled(now: number): readonly number[] {
    const settled = [...this.since]
      .filter(([, since]) => now - since >= PRESUMED_ONLINE_SETTLE_MS)
      .map(([deviceId]) => deviceId)
    for (const deviceId of settled) this.since.delete(deviceId)
    return settled
  }
}
