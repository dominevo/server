import type { CamProfile } from '@dominevo/types'
import { CLIMB_AFTER_MS, CLIMB_READS_BEFORE_MS } from './limits.js'

export interface ClimbSteps {
  /** Reads the better quality at the position. `false`: it cannot be shown now. */
  warm(to: CamProfile): Promise<boolean>
  go(to: CamProfile): void
}

/** A picture was there soonest on the smallest quality: a while later the one asked for follows. */
export class Climb {
  private timer: ReturnType<typeof setTimeout> | null = null
  private to: CamProfile | null = null
  /** The change could not be made, and may be possible once something is known. */
  private missed: CamProfile | null = null

  constructor(private readonly steps: ClimbSteps) {}

  after(to: CamProfile): void {
    if (this.to === to) return
    this.cancel()
    this.to = to
    this.timer = setTimeout(() => void this.read(to), CLIMB_AFTER_MS - CLIMB_READS_BEFORE_MS)
  }

  /** The device answered about more codecs. */
  retry(): void {
    const { missed } = this
    if (missed === null) return
    this.missed = null
    this.to = missed
    void this.change(missed)
  }

  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.to = null
    this.missed = null
  }

  private async read(to: CamProfile): Promise<void> {
    this.timer = null
    if (!(await this.isThere(to))) return
    this.timer = setTimeout(() => void this.change(to), CLIMB_READS_BEFORE_MS)
  }

  private async change(to: CamProfile): Promise<void> {
    this.timer = null
    // Played on since it was read: the pictures of now may be in the next group.
    if (await this.isThere(to)) this.steps.go(to)
  }

  /** `false` as well when the change was called off meanwhile. */
  private async isThere(to: CamProfile): Promise<boolean> {
    const isReady = await this.steps.warm(to).catch(() => false)
    if (this.to !== to) return false
    if (!isReady) this.missed = to
    return isReady
  }
}
