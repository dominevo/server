/** Counted samples and arrival may differ by this much before the clock is set right. */
export const SOUND_OFF_BY_MAX_MS = 100
/** A line that stood still delivers what it held at once: only what stays late for so long is a hole. */
const STAYS_LATE_MS = 400
const LOOKS_BACK_MS = 600

interface Lateness {
  readonly at: number
  readonly ms: number
}

/**
 * When sound was heard. Its packets arrive unevenly, so the first one sets the clock and the samples
 * drive it: each frame begins where the one before it ended. It is set again in one step, when it is
 * off by more than {@link SOUND_OFF_BY_MAX_MS}.
 */
export class SoundClock {
  private next: number | null = null
  private late: readonly Lateness[] = []

  /** @returns when the first sample of this sound was heard. */
  place(durationMs: number, arrivedAtMs: number): number {
    const at = this.startOf(arrivedAtMs - durationMs, arrivedAtMs)
    this.next = at + durationMs
    return at
  }

  private startOf(byArrival: number, now: number): number {
    const { next } = this
    if (next === null) return byArrival
    const off = byArrival - next
    // It cannot arrive before it was heard: the clock was set by one that came late.
    if (off < -SOUND_OFF_BY_MAX_MS) {
      this.late = []
      return byArrival
    }
    this.late = [...this.late.filter(({ at }) => now - at <= LOOKS_BACK_MS), { at: now, ms: off }]
    const [oldest] = this.late
    if (oldest === undefined || now - oldest.at < STAYS_LATE_MS) return next
    const least = Math.min(...this.late.map(({ ms }) => ms))
    if (least <= SOUND_OFF_BY_MAX_MS) return next
    this.late = []
    return next + least
  }
}
