import { describe, it, expect, vi } from 'vitest'
import { RecordedFeeder } from '../recorded-feeder'

/**
 * `RecordedFeeder.probe()` — what the hub logs when it refuses a viewer PLI
 * (planning#852). `parked` and `pendingAcks` must be the CREDIT GATE's own
 * condition, read off the real fields (`scrubPendingEpochMs`, `scrubTimer`,
 * `scrubCredit`, `scrubOutstanding`), not a parallel flag: a drag with two
 * unsettled pushes and a newer target waiting is parked; the ack that settles
 * the pushes un-parks it.
 */

const AU = (ptsMs: number, key: boolean) => ({
  data: new Uint8Array([0, 0, 0, 1, key ? 0x26 : 0x02]),
  ptsMs,
  keyframe: key,
  codec: 'H264' as const,
})
const SEG_MS = 10_000
const AUS = Array.from({ length: 250 }, (_, i) => AU(i * 40, i % 100 === 0))
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function harness() {
  const positions: { epochMs: number; seq: number | undefined }[] = []
  const deps = {
    deviceId: 101,
    profile: 'low',
    locate: vi.fn(
      async ({ epochMs }: { epochMs: number }) =>
        ({
          kind: 'segment',
          startMs: Math.floor(epochMs / SEG_MS) * SEG_MS,
          durMs: SEG_MS,
          bytes: 230_000,
        }) as const,
    ),
    readBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
    demux: vi.fn(async () => AUS),
    sink: { pushAccessUnit: () => {} },
    onState: () => {},
    onPosition: (epochMs: number, seq?: number) => positions.push({ epochMs, seq }),
    onLog: () => {},
    scrubDeadline: { tickMs: 200, firstTickMs: 200 },
  }
  return { deps, positions }
}

describe('RecordedFeeder.probe', () => {
  it('is idle and not parked before any drag', () => {
    const feeder = new RecordedFeeder(harness().deps)
    expect(feeder.probe()).toEqual({ pointer: 'idle', state: null, parked: false, pendingAcks: 0 })
    feeder.dispose()
  })

  it('is parked once two unacked pushes exhaust the credit and a newer target waits', async () => {
    const h = harness()
    const feeder = new RecordedFeeder(h.deps)
    feeder.beginScrub()
    expect(feeder.probe()).toMatchObject({ pointer: 'scrubbing', parked: false, pendingAcks: 0 })
    // Three different GOPs: the first two are pushed (credit 2 -> 0), the third parks.
    feeder.scrubTo(1_000_000)
    await sleep(60)
    feeder.scrubTo(1_004_100)
    await sleep(60)
    feeder.scrubTo(1_008_200)
    await sleep(60)
    const pushes = h.positions.filter((p) => p.seq !== undefined)
    expect(pushes).toHaveLength(2)
    expect(feeder.probe()).toMatchObject({ pointer: 'scrubbing', parked: true, pendingAcks: 2 })

    // The ack settles both pushes; the credit returns and the drag is no longer parked.
    const newest = pushes[1]?.seq
    if (newest === undefined) throw new Error('no push seq')
    feeder.scrubAck(newest)
    await sleep(60)
    expect(feeder.probe().parked).toBe(false)
    feeder.dispose()
  })

  it('is not parked while credit remains, even with an unacked push outstanding', async () => {
    const h = harness()
    const feeder = new RecordedFeeder(h.deps)
    feeder.beginScrub()
    feeder.scrubTo(1_000_000)
    await sleep(60)
    expect(feeder.probe()).toMatchObject({ parked: false, pendingAcks: 1 })
    feeder.dispose()
  })
})
