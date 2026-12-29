/**
 * "Automatic" on the hub's own protocol against "Automatic" over WebRTC, on the SAME links (D1316).
 * Both have the real controller; the links, the router's queue and the carriers are modelled.
 */
import { describe, expect, it } from 'vitest'
import { autoRig } from './fixtures/auto-rig.js'
import { LinkTrace, type TraceStep, wave } from './fixtures/link-trace.js'
import { rankOf, type Served, servedAt } from './fixtures/quality-camera.js'
import type { CarrierName } from './fixtures/session-rig.js'
import { runWebrtc, type WebrtcRun } from './fixtures/webrtc-link-model.js'

const CARRIERS: readonly CarrierName[] = ['web-socket', 'data-channel']
const SAMPLE_MS = 100
/** A broken picture stays on the screen until the next keyframe. */
const GOP_MS = 2_000

interface Case {
  readonly name: string
  readonly steps: readonly TraceStep[]
  readonly roundTripMs: number
  readonly ms: number
}

const steady = (kbps: number, roundTripMs: number, ms = 120_000): Case => ({
  name: `${kbps / 1000} Mbit/s, ${roundTripMs} ms`,
  steps: [{ at: 0, kbps }],
  roundTripMs,
  ms,
})
const falls = (to: number): Case => ({
  name: `20 Mbit/s, one minute of ${to / 1000}, and back`,
  steps: [
    { at: 0, kbps: 20_000 },
    { at: 30_000, kbps: to },
    { at: 90_000, kbps: 20_000 },
  ],
  roundTripMs: 50,
  ms: 240_000,
})
const waves = (everyMs: number): Case => ({
  name: `12 and 4 Mbit/s, ${everyMs / 1000} s each`,
  steps: wave(12_000, 4_000, everyMs, 300_000),
  roundTripMs: 50,
  ms: 300_000,
})

const STEADY = [
  steady(100_000, 6),
  steady(20_000, 50),
  steady(20_000, 200),
  steady(10_000, 80),
  steady(7_500, 50),
  steady(4_000, 50),
  steady(2_200, 50),
  steady(1_000, 80),
  steady(500, 80),
]
const FALLING = [falls(3_500), falls(1_200), falls(500)]
const WAVES = [waves(10_000), waves(3_000)]

interface Compared {
  /** Time with a lower quality than WebRTC while its picture was whole, and the longest of it. */
  readonly lowerMs: number
  readonly lowerAtOnceMs: number
  readonly higherMs: number
}

function compare(served: readonly Served[], webrtc: WebrtcRun, ms: number): Compared {
  let lowerMs = 0
  let higherMs = 0
  let lowerAtOnceMs = 0
  let now = 0
  for (let at = 0; at < ms; at += SAMPLE_MS) {
    const under = rankOf(servedAt(served, at)) - rankOf(servedAt(webrtc.served, at))
    const isWhole = !webrtc.brokenAt.some((broken) => broken <= at && at - broken < GOP_MS)
    now = under > 0 && isWhole ? now + SAMPLE_MS : 0
    if (now > 0) lowerMs += SAMPLE_MS
    if (under < 0) higherMs += SAMPLE_MS
    lowerAtOnceMs = Math.max(lowerAtOnceMs, now)
  }
  return { lowerMs, lowerAtOnceMs, higherMs }
}

async function runBoth({ steps, roundTripMs, ms }: Case, carrier: CarrierName) {
  const trace = new LinkTrace(steps, roundTripMs)
  const webrtc = runWebrtc(trace, ms)
  const auto = autoRig(carrier, trace)
  await auto.rig.run(ms, 5)
  auto.rig.session.close('normal')
  const [ended] = auto.rig.lines('media stream ended')
  return {
    served: auto.served(),
    stoodStillMs: Number(ended?.meta['stoodStillLongestMs']),
    webrtc,
    ...compare(auto.served(), webrtc, ms),
  }
}

const climbs = (served: readonly Served[]): readonly Served[] =>
  served.filter(({ step }, index) => {
    const before = served[index - 1]
    return before !== undefined && rankOf(step) < rankOf(before.step)
  })

const both = (cases: readonly Case[]): (readonly [string, CarrierName, Case])[] =>
  cases.flatMap((one) => CARRIERS.map((carrier) => [one.name, carrier, one] as const))

describe('automatic quality against the WebRTC view, on the same link', () => {
  it.each(both(STEADY))('%s, %s: as good within two seconds, and it stays', async (...args) => {
    const { served, lowerMs, webrtc, stoodStillMs } = await runBoth(args[2], args[1])
    expect(lowerMs).toBeLessThanOrEqual(2_000)
    expect(rankOf(servedAt(served, args[2].ms))).toBeLessThanOrEqual(
      rankOf(servedAt(webrtc.served, args[2].ms)),
    )
    // One change to where the link belongs, and none after it.
    expect(served.length).toBeLessThanOrEqual(2)
    expect(stoodStillMs).toBeLessThan(2_000)
  })

  it.each(both(FALLING))('%s, %s: down in time, and back up no later', async (...args) => {
    const { served, lowerMs, lowerAtOnceMs, higherMs, stoodStillMs } = await runBoth(
      args[2],
      args[1],
    )
    expect(lowerMs).toBeLessThan(higherMs + 1_000)
    expect(lowerAtOnceMs).toBeLessThanOrEqual(6_000)
    expect(stoodStillMs).toBeLessThan(2_000)
    // The first step down is there within one window of the loss that asks for it.
    expect(served.find(({ at }) => at > 30_000)?.at).toBeLessThan(36_000)
    expect(servedAt(served, args[2].ms)).toBe('high')
  })

  it.each(both(WAVES))('%s, %s: it does not go up and down with the link', async (...args) => {
    const { served, lowerMs, higherMs } = await runBoth(args[2], args[1])
    const ups = climbs(served.slice(2)).map(({ at }) => at)
    expect(ups.length).toBeLessThanOrEqual(3)
    // Each time that a quality failed it waits longer before it is tried again.
    const waits = ups.slice(1).map((at, index) => at - (ups[index] ?? 0))
    expect(Math.min(...waits, Infinity)).toBeGreaterThan(30_000)
    expect(lowerMs).toBeLessThan(higherMs)
  })

  it('goes up only on 1.5 times what the next quality needs, where WebRTC takes less', async () => {
    // 6 Mbit/s fit into 8.5, and leave no room for a link that gets a little slower.
    const { served, webrtc } = await runBoth(steady(8_500, 50), 'web-socket')
    expect(servedAt(webrtc.served, 100_000)).toBe('high')
    expect(served.map(({ step }) => step)).toEqual(['low', 'mid'])
  })
})
