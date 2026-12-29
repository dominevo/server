import type { PathShape } from './carrier-models.js'

/** From this moment the link carries so much. */
export interface TraceStep {
  readonly at: number
  readonly kbps: number
}

/** The speed of one link over time: the same one is fed to both transports. */
export class LinkTrace implements PathShape {
  readonly bitsPerSecond: number

  constructor(
    readonly steps: readonly TraceStep[],
    readonly roundTripMs: number,
  ) {
    this.bitsPerSecond = (steps[0]?.kbps ?? 0) * 1000
  }

  leavesAt(from: number, bits: number): number {
    let at = from
    let left = bits
    for (;;) {
      const next = this.steps.find((step) => step.at > at)?.at ?? Infinity
      const kbps = this.steps.findLast((step) => step.at <= at)?.kbps ?? 0
      const carried = (next - at) * kbps
      if (carried >= left) return at + left / kbps
      left -= carried
      at = next
    }
  }
}

/** The link goes back and forth between two speeds. */
export const wave = (one: number, other: number, everyMs: number, ms: number): TraceStep[] =>
  Array.from({ length: Math.ceil(ms / everyMs) }, (_, index) => ({
    at: index * everyMs,
    kbps: index % 2 === 0 ? one : other,
  }))
