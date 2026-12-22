/**
 * `getTrackReport` (planning#1392): the media audit of ONE track as the operator reads it. Each rule
 * is pinned by a case that fails without it: a missing kind carries the reason the track recorded
 * (D400), the keyframe cascade names its head, an active track reports nothing missing, an unread
 * part is `null` with a reason (never "no media"), the findings are cut and the cut is counted.
 */
import { describe, expect, it } from 'vitest'
import type { MediaFileInfo, Track, TrackFinding, TrackMediaAudit } from '@dominevo/types'
import { TRACK_REPORT_FINDING_LIMIT } from '@dominevo/types'
import { trackReport, type TrackReportPorts } from '../run.js'

const FIRST = 1_800_000_000_000

function trackRow(extra: Partial<Track> = {}): Track {
  return {
    trackId: 't1',
    deviceId: 7,
    className: 'person',
    firstSeen: FIRST,
    lastSeen: FIRST + 4_000,
    active: false,
    state: 'closed',
    positions: [],
    snapshots: [],
    ...extra,
  } as Track
}

const media = (...kinds: string[]): MediaFileInfo[] =>
  kinds.map(
    (kind, i) => ({ mediaId: i + 1, kind, sizeBytes: 10, timestamp: FIRST + i }) as MediaFileInfo,
  )

function finding(code: TrackFinding['code'], detail = code): TrackFinding {
  return { deviceId: 7, trackId: 't1', className: 'person', code, detail }
}

function ports(over: Partial<TrackReportPorts> = {}): TrackReportPorts {
  return {
    readTrack: async () => trackRow(),
    listMedia: async () => media('thumbnail', 'keyFrame', 'firstFrame', 'lastFrame'),
    auditTrack: async (i): Promise<TrackMediaAudit> => ({
      deviceId: i.deviceId,
      trackId: i.trackId,
      found: true,
      findings: [],
    }),
    readAddresses: async () => ({
      roles: { appConnections: { resolved: ['https://hub.example'] } },
    }),
    ...over,
  }
}

const INPUT = { deviceId: 7, trackId: 't1' }

describe('trackReport', () => {
  it('reports a complete closed track with links and an empty findings list', async () => {
    const out = await trackReport(ports(), INPUT)
    expect(out.found).toBe(true)
    expect(out.track).toMatchObject({ className: 'person', durationMs: 4_000, active: false })
    expect(out.media?.missing).toEqual([])
    expect(out.media?.findings).toEqual([])
    expect(out.media?.keyFrames).toEqual({ keyFrame: true, keyFrameSmall: false })
    expect(out.links?.admin).toBe('https://hub.example/devices/7')
    expect(out.unavailable).toEqual({})
  })

  it('names every missing kind with the reason the track recorded for the keyFrame', async () => {
    const out = await trackReport(
      ports({
        readTrack: async () => trackRow({ previewMissReason: 'no-key-frame capture=native-miss' }),
        listMedia: async () => media('thumbnail', 'firstFrame'),
      }),
      INPUT,
    )
    expect(out.media?.missing).toEqual([
      { kind: 'keyFrame', reason: 'no-key-frame capture=native-miss' },
      {
        kind: 'lastFrame',
        reason: 'follows the missing keyFrame: no-key-frame capture=native-miss',
      },
    ])
  })

  it('says the cause was not recorded instead of inventing one', async () => {
    const out = await trackReport(
      ports({ listMedia: async () => media('thumbnail', 'firstFrame') }),
      INPUT,
    )
    expect(out.media?.missing.map((m) => m.reason)).toEqual([
      'no reason recorded on the track (it predates the record, or the capture was never attempted)',
      'follows the missing keyFrame: cause not recorded',
    ])
  })

  it('a kind missing next to a present keyFrame has no cascade reason', async () => {
    const out = await trackReport(
      ports({ listMedia: async () => media('thumbnail', 'keyFrame', 'firstFrame') }),
      INPUT,
    )
    expect(out.media?.missing).toEqual([
      { kind: 'lastFrame', reason: 'no reason recorded for this kind' },
    ])
  })

  it('an active track has nothing missing: its media is still being written', async () => {
    const out = await trackReport(
      ports({ readTrack: async () => trackRow({ active: true }), listMedia: async () => [] }),
      INPUT,
    )
    expect(out.media?.missing).toEqual([])
  })

  it('cuts the findings at the limit and counts what it left out', async () => {
    const many = Array.from({ length: TRACK_REPORT_FINDING_LIMIT + 4 }, () => finding('FF_EQ_LF'))
    const out = await trackReport(
      ports({
        auditTrack: async (i) => ({
          deviceId: i.deviceId,
          trackId: i.trackId,
          found: true,
          findings: many,
        }),
      }),
      INPUT,
    )
    expect(out.media?.findings).toHaveLength(TRACK_REPORT_FINDING_LIMIT)
    expect(out.media?.findingsTruncated).toBe(4)
  })

  it('an audit that could not run is null findings with a reason, not an empty list', async () => {
    const out = await trackReport(
      ports({
        auditTrack: async () => {
          throw new Error('track store is not ready')
        },
      }),
      INPUT,
    )
    expect(out.media?.findings).toBeNull()
    expect(out.unavailable['findings']).toBe('track store is not ready')
    expect(out.media?.missing).toEqual([])
  })

  it('an unreadable media index is null media with a reason, never "no media"', async () => {
    const out = await trackReport(
      ports({
        listMedia: async () => {
          throw new Error('index closed')
        },
      }),
      INPUT,
    )
    expect(out.media).toBeNull()
    expect(out.unavailable['media']).toBe('index closed')
    expect(out.found).toBe(true)
  })

  it('an unreadable track is found null; an answered "no such track" is found false', async () => {
    const failed = await trackReport(
      ports({
        readTrack: async () => {
          throw new Error('store down')
        },
      }),
      INPUT,
    )
    expect(failed.found).toBeNull()
    expect(failed.unavailable['track']).toBe('store down')
    const gone = await trackReport(ports({ readTrack: async () => null }), INPUT)
    expect(gone.found).toBe(false)
    expect(gone.track).toBeNull()
  })

  it('links are null with the reason when no usable address is flagged', async () => {
    const out = await trackReport(
      ports({
        readAddresses: async () => ({
          roles: { appConnections: { resolved: ['http://127.0.0.1:4443'] } },
        }),
      }),
      INPUT,
    )
    expect(out.links).toEqual({ admin: null, viewer: null })
    expect(out.linksUnavailable).toMatch(/no non-loopback address/)
  })

  it('an address read that failed is a reason, not a silent null link', async () => {
    const out = await trackReport(
      ports({
        readAddresses: async () => {
          throw new Error('local-network down')
        },
      }),
      INPUT,
    )
    expect(out.links).toBeNull()
    expect(out.linksUnavailable).toBe('local-network down')
  })
})
