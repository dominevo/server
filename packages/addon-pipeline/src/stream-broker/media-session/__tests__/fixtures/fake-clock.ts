import type { SessionClock } from '../../session-clock.js'

interface Timer {
  readonly at: number
  readonly order: number
  readonly run: () => void
}

/** Time that moves only when a spec moves it; what is due at the same moment runs in the order asked. */
export class FakeClock implements SessionClock {
  private time = 0
  private order = 0
  private timers: Timer[] = []

  constructor(private readonly epoch = 1_700_000_000_000) {}

  now(): number {
    return this.time
  }

  wallNow(): number {
    return this.epoch + this.time
  }

  get pending(): number {
    return this.timers.length
  }

  after(ms: number, run: () => void): () => void {
    const timer: Timer = { at: this.time + ms, order: this.order++, run }
    // Kept in order: the models set a timer per packet.
    let place = this.timers.length
    while (place > 0 && (this.timers[place - 1]?.at ?? 0) > timer.at) place -= 1
    this.timers.splice(place, 0, timer)
    return () => {
      this.timers = this.timers.filter((other) => other !== timer)
    }
  }

  advance(ms: number): void {
    const until = this.time + ms
    for (let next = this.timers[0]; next !== undefined && next.at <= until; next = this.timers[0]) {
      this.timers.shift()
      this.time = Math.max(this.time, next.at)
      next.run()
    }
    this.time = until
  }
}
