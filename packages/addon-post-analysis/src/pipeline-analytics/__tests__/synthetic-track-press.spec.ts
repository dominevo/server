/**
 * A sensor marker's picture: when it was TAKEN, and never at the cost of the event (D1334).
 *
 * The marker used to be answered only after its snapshot, and to store whatever the cache held
 * under the time of the press: the notification waited for the picture, then passed an old one
 * through its age gate as if it showed the press.
 */
import type { Track } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type MarkerSnapshot,
  type MarkerSnapshotAsk,
  type PressStillClient,
  type SyntheticMediaOutcome,
  SyntheticTrackMaterializer,
} from '../services/synthetic-track.js'

const PRESS_AT = 1_790_000_000_000
const base64 = Buffer.from('jpeg').toString('base64')

const press = (kind = 'doorbell') =>
  ({
    cameraId: 5,
    sourceDeviceId: 5,
    source: 'sensor',
    kind,
    timestamp: PRESS_AT,
    maxFrameAgeMs: 2_000,
  }) as const

interface World {
  readonly m: SyntheticTrackMaterializer
  readonly rows: Track[]
  readonly puts: number[]
  readonly asks: MarkerSnapshotAsk[]
  readonly cuts: number[]
  readonly outcomes: SyntheticMediaOutcome[]
  readonly errors: string[]
}

function world(opts: {
  readonly snapshot?: (ask: MarkerSnapshotAsk) => Promise<MarkerSnapshot | null>
  readonly pressStill?: PressStillClient
  readonly retryDelaysMs?: readonly number[]
}): World {
  const rows: Track[] = []
  const puts: number[] = []
  const asks: MarkerSnapshotAsk[] = []
  const cuts: number[] = []
  const outcomes: SyntheticMediaOutcome[] = []
  const errors: string[] = []
  const cut = opts.pressStill
  const m = new SyntheticTrackMaterializer({
    snapshot: {
      getSnapshot: async (ask) => {
        asks.push(ask)
        return opts.snapshot === undefined ? null : opts.snapshot(ask)
      },
    },
    ...(cut !== undefined
      ? {
          pressStill: async (deviceId: number, atMs: number) => {
            cuts.push(atMs)
            return cut(deviceId, atMs)
          },
          pressStillTimeoutMs: 30,
        }
      : {}),
    media: {
      put: async (put) => {
        puts.push(put.timestamp)
        return 77
      },
    },
    tracks: { persistSyntheticTrack: async (track) => void rows.push(track) },
    makeId: () => 'marker',
    now: () => PRESS_AT + 50,
    retryDelaysMs: opts.retryDelaysMs ?? [],
    onMediaOutcome: (outcome) => outcomes.push(outcome),
    onError: (scope, err) => errors.push(`${scope}: ${String(err)}`),
  })
  return { m, rows, puts, asks, cuts, outcomes, errors }
}

const snapshotAt = (capturedAt: number | null | undefined) => async (): Promise<MarkerSnapshot> =>
  capturedAt === undefined
    ? { base64, contentType: 'image/jpeg' }
    : { base64, contentType: 'image/jpeg', capturedAt }

describe('a sensor marker is answered before its picture', () => {
  it('answers with the row written while the camera has not answered', async () => {
    let answer: (image: MarkerSnapshot | null) => void = () => undefined
    const w = world({ snapshot: () => new Promise((resolve) => (answer = resolve)) })

    const result = await w.m.materializeOrShare(press('contact'))

    expect(result.kind).toBe('materialized')
    expect(w.rows.map((row) => row.snapshots.length)).toEqual([0])
    const landing = w.m.mediaLanding('marker')
    expect(landing).toBeDefined()

    answer({ base64, contentType: 'image/jpeg', capturedAt: PRESS_AT + 300 })
    await landing
    expect(w.rows.map((row) => row.snapshots.length)).toEqual([0, 1])
    expect(w.m.mediaLanding('marker')).toBeUndefined()
  })
})

describe('a frame is stored with the time it was taken', () => {
  it('a cached frame of a second ago keeps its own time', async () => {
    const w = world({ snapshot: snapshotAt(PRESS_AT - 1_000) })
    await w.m.materializeOrShare(press('contact'))
    await w.m.whenMediaSettled()
    expect(w.puts).toEqual([PRESS_AT - 1_000])
    expect(w.rows[1]?.snapshots[0]?.timestamp).toBe(PRESS_AT - 1_000)
    expect(w.outcomes).toMatchObject([{ outcome: 'landed', source: 'snapshot', offsetMs: -1_000 }])
  })

  it.each([
    ['older than the bound', PRESS_AT - 9_000, /taken 9000ms before the event/],
    ['of unknown time', undefined, /does not say when it was taken/],
    ['a generated card', null, /shows no photograph/],
  ])('a frame %s is refused, with the reason', async (_name, capturedAt, reason) => {
    const w = world({ snapshot: snapshotAt(capturedAt) })
    await w.m.materializeOrShare(press('contact'))
    await w.m.whenMediaSettled()
    expect(w.puts).toEqual([])
    expect(w.outcomes).toMatchObject([{ outcome: 'gave-up' }])
    expect(w.outcomes[0]?.reason).toMatch(reason)
  })

  it('asks for a frame no older than the event needs, and never forces one', async () => {
    const w = world({ snapshot: snapshotAt(PRESS_AT) })
    await w.m.materializeOrShare(press('contact'))
    await w.m.whenMediaSettled()
    expect(w.asks).toEqual([{ deviceId: 5, maxAgeMs: 2_050 }])
  })
})

describe('a press is pictured from the live window first', () => {
  it('the window has it: the frame is the instant of the press and no camera is asked', async () => {
    const w = world({ pressStill: async () => ({ base64, contentType: 'image/jpeg' }) })
    await w.m.materializeOrShare(press())
    await w.m.whenMediaSettled()
    expect(w.cuts).toEqual([PRESS_AT])
    expect(w.asks).toEqual([])
    expect(w.puts).toEqual([PRESS_AT])
    expect(w.outcomes).toMatchObject([
      { outcome: 'landed', attempt: 0, source: 'live-window', offsetMs: 0 },
    ])
  })

  it.each([
    ['misses', async () => Promise.reject(new Error('no live window')), /no live window/],
    ['hangs', () => new Promise<never>(() => undefined), /no frame after 30ms/],
  ])('the window %s: the snapshot with its true time, and the miss is named', async (_n, cut, why) => {
    const w = world({ pressStill: cut, snapshot: snapshotAt(PRESS_AT + 700) })
    await w.m.materializeOrShare(press())
    await w.m.whenMediaSettled()
    expect(w.puts).toEqual([PRESS_AT + 700])
    expect(w.outcomes).toMatchObject([{ outcome: 'landed', source: 'snapshot', offsetMs: 700 }])
    expect(w.errors[0]).toMatch(why)
  })

  it('the window is asked once: a retry asks the camera', async () => {
    const w = world({
      pressStill: async () => Promise.reject(new Error('no live window')),
      retryDelaysMs: [0, 0],
    })
    await w.m.materializeOrShare(press())
    await w.m.whenMediaSettled()
    expect(w.cuts).toHaveLength(1)
    expect(w.asks).toHaveLength(3)
    expect(w.outcomes).toMatchObject([{ outcome: 'gave-up', attempt: 2 }])
  })

  it('another sensor never cuts the window', async () => {
    const w = world({
      pressStill: async () => ({ base64, contentType: 'image/jpeg' }),
      snapshot: snapshotAt(PRESS_AT),
    })
    await w.m.materializeOrShare(press('contact'))
    await w.m.whenMediaSettled()
    expect(w.cuts).toEqual([])
    expect(w.asks).toHaveLength(1)
  })
})
