/**
 * What a transport without packets and without a new offer asks of the ladder (D1316). Each option
 * is set against the ladder without it, which is that of the WebRTC view.
 */
import { describe, expect, it } from 'vitest'
import { ADAPTIVE_CONFIG, ADAPTIVE_TICK_MS } from '../adaptive-config.js'
import { AdaptiveController, type AdaptiveControllerOptions } from '../adaptive-controller.js'

type Link = 'whole' | 'frozen'

function rig(options: Partial<AdaptiveControllerOptions>) {
  const calls: string[] = []
  const controller = new AdaptiveController({
    initialTier: 'low',
    config: ADAPTIVE_CONFIG,
    expectedTierKbps: (tier) => ({ high: 6_000, mid: 1_800, low: 700 })[tier],
    onSwitchTier: (tier) => calls.push(tier),
    onReduceMtu: () => calls.push('mtu'),
    onTranscodeDown: () => calls.push('smallest'),
    ...options,
  })
  let now = 0
  let packets = 0
  const run = (ms: number, link: Link, probeKbps: number | null = null): void => {
    for (const until = now + ms; now < until; ) {
      now += ADAPTIVE_TICK_MS
      packets += 100
      const over = { receivedKbps: link === 'whole' ? 700 : 0, sentKbps: 700, windowMs: 2_000 }
      controller.onThroughput(
        {
          ...{ delivery: over, recent: over, clientReporting: true },
          ...{ telemetryShared: false, serverSending: true },
        },
        now,
      )
      controller.onRtt(50, now)
      controller.onCapacity({ rembKbps: null, probeKbps, probeFresh: probeKbps !== null })
      controller.onLoss({ packetsLost: 0, highestSequence: packets }, now)
      controller.tick(now)
    }
  }
  return { calls, controller, run, at: () => now }
}

describe('the ladder for a transport of another kind', () => {
  it('climbs only on proof: without it the hold says so, where the WebRTC view tries', () => {
    const proven = rig({ provenCapacityOnly: true })
    proven.run(60_000, 'whole')
    expect(proven.calls).toEqual([])
    expect(proven.controller.climbHold).toMatchObject({ code: 'capacity', nextTier: 'mid' })
    proven.run(20_000, 'whole', 2_500)
    expect(proven.calls).toEqual(['mid'])

    const tries = rig({})
    tries.run(60_000, 'whole')
    expect(tries.calls[0]).toBe('mid')
  })

  it('steps over a quality that is not there, up and down', () => {
    const { calls, run } = rig({ tiers: () => ['high', 'low'], provenCapacityOnly: true })
    run(20_000, 'whole', 20_000)
    run(20_000, 'frozen')
    expect(calls).toEqual(['high', 'low'])

    const all = rig({ provenCapacityOnly: true })
    all.run(20_000, 'whole', 20_000)
    expect(all.calls[0]).toBe('mid')
  })

  it('the quality that is served is on the ladder, whatever is said of it', () => {
    const { calls, run } = rig({ initialTier: 'mid', tiers: () => ['low'], withoutMtuStep: true })
    run(10_000, 'frozen')
    expect(calls).toEqual(['low'])
  })

  it('goes from the lowest quality to the bottom step at once when there are no packets', () => {
    const { calls, run } = rig({ withoutMtuStep: true })
    run(16_000, 'frozen')
    expect(calls).toEqual(['smallest'])

    const packets = rig({})
    packets.run(16_000, 'frozen')
    expect(packets.calls).toEqual(['mtu'])
  })

  it('leaves the bottom step for the lowest quality, on what that one needs', () => {
    const { calls, run, controller } = rig({
      ...{ withoutMtuStep: true, provenCapacityOnly: true },
      onTranscodeUp: () => calls.push('out'),
    })
    run(16_000, 'frozen')
    // Enough for low, not for the quality above it.
    run(60_000, 'whole', 1_000)
    expect(calls).toEqual(['smallest', 'out'])
    expect(controller.currentTier).toBe('low')

    const straight = rig({ withoutMtuStep: true, provenCapacityOnly: true })
    straight.run(16_000, 'frozen')
    straight.run(60_000, 'whole', 1_000)
    expect(straight.calls).toEqual(['smallest'])
  })

  it('waits longer for the lowest quality each time that it failed', () => {
    const { calls, run, at } = rig({
      ...{ withoutMtuStep: true, provenCapacityOnly: true },
      onTranscodeUp: () => calls.push('out'),
    })
    const waited: number[] = []
    for (let round = 1; round <= 3; round += 1) {
      while (calls.filter((call) => call === 'smallest').length < round) run(2_000, 'frozen')
      const from = at()
      while (calls.filter((call) => call === 'out').length < round) run(2_000, 'whole', 1_000)
      waited.push(at() - from)
    }
    expect(waited[1]).toBeGreaterThan(waited[0] ?? Infinity)
    expect(waited[2]).toBeGreaterThan(waited[1] ?? Infinity)
  })

  it('may be told that it stands on the bottom step', () => {
    const { calls, controller, run, at } = rig({ withoutMtuStep: true })
    controller.settleOn('low', at(), true)
    run(30_000, 'frozen')
    expect(calls).toEqual([])
  })
})
