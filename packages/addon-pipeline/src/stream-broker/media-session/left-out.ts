/** Why a packet of sound was not sent, and how many were not for that reason. */
export type LeftOut = Readonly<Record<string, number>>

/**
 * Counts what is not sent, each under the name of its reason (planning#1751): sound that is missing without
 * a count looks the same as sound that never came.
 */
export class LeftOutCount {
  private readonly counts = new Map<string, number>()

  add(reason: string, packets = 1): void {
    if (packets > 0) this.counts.set(reason, (this.counts.get(reason) ?? 0) + packets)
  }

  addAll(others: LeftOut): void {
    for (const [reason, packets] of Object.entries(others)) this.add(reason, packets)
  }

  /** Only the reasons there were. */
  get facts(): LeftOut {
    return Object.fromEntries(this.counts)
  }
}
