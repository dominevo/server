/**
 * A scrub pinned to `low` on a camera that records only `high` (planning#852).
 *
 * The client pins the drag to `low`. Seek resolves the tier through the
 * session (`playAt` -> `resolveProfile`); the scrub tick used to locate on the
 * pinned tier alone, logged `scrub-feeder:no-footage` and pushed nothing, for
 * every tick of the drag. Here the REAL feeder and the REAL session run
 * against a recording that has `high` footage only.
 */
import { describe, expect, it, vi } from 'vitest'
import { type LocateResult, RecordedFeeder } from '../recorded-feeder.js'
import { TimelineSession } from '../timeline-session.js'

const flush = () => new Promise<void>((r) => setTimeout(r, 15))

const AU = (ptsMs: number, key = false) => ({
  data: new Uint8Array([0, 0, 0, 1, key ? 0x26 : 0x02]),
  ptsMs,
  keyframe: key,
  codec: 'H265' as const,
})

const HIGH_ONLY = async (args: { profile: string; epochMs: number }): Promise<LocateResult> =>
  args.profile === 'high'
    ? {
        kind: 'segment',
        startMs: Math.floor(args.epochMs / 1000) * 1000,
        durMs: 1000,
        bytes: 3,
      }
    : { kind: 'gap', nearestEdgeMs: null, prevEndMs: null }

function rig() {
  const pushed: Array<{ profile: string; ts: number }> = []
  const logs: Array<{ msg: string; data: Record<string, unknown> }> = []
  const built: string[] = []
  const ts: TimelineSession = new TimelineSession({
    mayPlay: () => true,
    session: {
      setLiveFeedGate: () => {},
      pushRecordedAccessUnit: () => {},
      requestKeyframe: () => {},
      sendControl: () => {},
      takeVideoWireRtpTs: () => undefined,
    },
    deviceId: 3629,
    locate: HIGH_ONLY,
    onLog: (msg, data) => logs.push({ msg, data }),
    makeFeeder: (profile) => {
      built.push(profile)
      return new RecordedFeeder({
        deviceId: 3629,
        profile,
        locate: HIGH_ONLY,
        readBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
        demux: vi.fn(async () => [AU(0, true), AU(40), AU(80)]),
        sink: {
          pushAccessUnit: (_d, rtp) => pushed.push({ profile, ts: rtp }),
        },
        onState: () => {},
        onPosition: () => {},
        onLog: (msg, data) => logs.push({ msg, data }),
        onScrubTierMiss: (miss) => void ts.handleScrubTierMiss(miss),
      })
    },
  })
  return { ts, pushed, logs, built }
}

describe('scrub tier fallback (planning#852)', () => {
  it('a low-pinned scrub on a high-only recording falls back to high and pushes frames', async () => {
    const r = rig()
    await r.ts.handleControl({ t: 'setProfile', profile: 'low' })
    await r.ts.handleControl({ t: 'scrubStart', dragId: 'd1' })
    expect(r.built).toEqual(['low'])

    await r.ts.handleControl({ t: 'scrubTo', epoch: 6500 })
    await flush()
    await r.ts.handleControl({ t: 'scrubTo', epoch: 7500 })
    await flush()

    expect(r.built).toEqual(['low', 'high'])
    expect(r.pushed.length).toBeGreaterThan(0)
    expect(r.pushed.every((p) => p.profile === 'high')).toBe(true)
    r.ts.dispose()
  })

  it('says so, with the device id, once per drag', async () => {
    const r = rig()
    await r.ts.handleControl({ t: 'setProfile', profile: 'low' })
    await r.ts.handleControl({ t: 'scrubStart', dragId: 'd1' })
    await r.ts.handleControl({ t: 'scrubTo', epoch: 6500 })
    await flush()
    await r.ts.handleControl({ t: 'scrubTo', epoch: 7500 })
    await flush()
    // The feeder's own line (scrub optimisations off) shares the name; ours names the tiers.
    const degraded = r.logs.filter(
      (l) => l.msg === 'scrub-feeder:profile-degraded' && l.data['served'] !== undefined,
    )
    expect(degraded).toHaveLength(1)
    expect(degraded[0]?.data).toMatchObject({
      deviceId: 3629,
      requested: 'low',
      served: 'high',
      dragId: 'd1',
    })
    r.ts.dispose()
  })

  it('a recording with no footage on ANY tier stays a gap: no rebuild', async () => {
    let built = 0
    const empty = new TimelineSession({
      mayPlay: () => true,
      session: {
        setLiveFeedGate: () => {},
        pushRecordedAccessUnit: () => {},
        requestKeyframe: () => {},
        sendControl: () => {},
      },
      deviceId: 3629,
      locate: async () => ({ kind: 'gap', nearestEdgeMs: null, prevEndMs: null }),
      makeFeeder: () => {
        built += 1
        return {
          seek: async () => {},
          setRate: () => {},
          stepFrame: () => {},
          beginScrub: () => {},
          scrubTo: () => {},
          scrubAck: () => {},
          dispose: () => {},
        }
      },
    })
    await empty.handleControl({ t: 'setProfile', profile: 'low' })
    await empty.handleControl({ t: 'scrubStart', dragId: 'd1' })
    await empty.handleScrubTierMiss({ epochMs: 6500, dragId: 'd1' })
    expect(built).toBe(1)
    empty.dispose()
  })
})

/** `high` everywhere, `low` with a hole from 10 s to 400 s (planning#1368). */
function holedRig(options: { mayStepUp?: () => boolean; lowFails?: () => boolean } = {}) {
  const built: string[] = []
  const pushed: string[] = []
  const locate = async (args: { profile: string; epochMs: number }): Promise<LocateResult> => {
    const { profile, epochMs } = args
    if (profile === 'low' && options.lowFails?.() === true) throw new Error('segment read timeout')
    if (profile === 'low' && epochMs >= 10_000 && epochMs < 400_000) {
      return { kind: 'gap', nearestEdgeMs: 400_000, prevEndMs: 10_000 }
    }
    if (profile === 'mid') return { kind: 'gap', nearestEdgeMs: null, prevEndMs: null }
    return { kind: 'segment', startMs: Math.floor(epochMs / 1000) * 1000, durMs: 1000, bytes: 3 }
  }
  const ts: TimelineSession = new TimelineSession({
    mayPlay: () => true,
    session: {
      setLiveFeedGate: () => {},
      pushRecordedAccessUnit: () => {},
      requestKeyframe: () => {},
      sendControl: () => {},
      takeVideoWireRtpTs: () => undefined,
    },
    deviceId: 3629,
    locate,
    ...(options.mayStepUp === undefined ? {} : { mayStepUp: options.mayStepUp }),
    makeFeeder: (profile) => {
      built.push(profile)
      return new RecordedFeeder({
        deviceId: 3629,
        profile,
        locate,
        readBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
        demux: vi.fn(async () => [AU(0, true), AU(40), AU(80)]),
        sink: { pushAccessUnit: () => pushed.push(profile) },
        onState: () => {},
        onPosition: () => {},
        onScrubTierMiss: (miss) => void ts.handleScrubTierMiss(miss),
      })
    },
  })
  const drag = async (epoch: number): Promise<void> => {
    await ts.handleControl({ t: 'scrubTo', epoch })
    await flush()
    ts.handleControl({ t: 'scrubAck' })
    await flush()
  }
  const start = async (): Promise<void> => {
    await ts.handleControl({ t: 'setProfile', profile: 'low' })
    await ts.handleControl({ t: 'scrubStart', dragId: 'd1' })
  }
  return { ts, built, pushed, drag, start }
}

describe('what a miss on the quality of a drag leads to (planning#1368)', () => {
  it('goes back to it at the next position that it has', async () => {
    const r = holedRig()
    await r.start()
    await r.drag(200_000)
    expect(r.built).toEqual(['low', 'high'])

    await r.drag(500_000)

    expect(r.built).toEqual(['low', 'high', 'low'])
    expect(r.pushed.at(-1)).toBe('low')
    r.ts.dispose()
  })

  it('does not leave it for a lookup that failed', async () => {
    let lookups = 0
    // The drag's own lookup finds a hole; the one that looks for another quality times out.
    const r = holedRig({ lowFails: () => (lookups += 1) > 1 })
    await r.start()
    await r.drag(200_000)

    expect(r.built).toEqual(['low'])
    r.ts.dispose()
  })

  it('holds where a higher quality has no room, and asks again after a position it has', async () => {
    let hasRoom = false
    const r = holedRig({ mayStepUp: () => hasRoom })
    await r.start()
    await r.drag(200_000)
    expect(r.built).toEqual(['low'])
    expect(r.pushed).toEqual([])

    await r.drag(5_000)
    hasRoom = true
    await r.drag(200_000)

    expect(r.built).toEqual(['low', 'high'])
    r.ts.dispose()
  })

  it('keeps the release of a drag on it when its lookup fails', async () => {
    let fails = false
    const r = holedRig({ lowFails: () => fails })
    await r.start()
    await r.drag(5_000)
    fails = true
    await r.ts.handleControl({ t: 'scrubCommit', epoch: 500_000, dragId: 'd1' })
    await flush()

    expect(r.built).toEqual(['low'])
    r.ts.dispose()
  })
})
