import type { MediaFileInfo, MediaFileKind } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createNoopLogger } from '../../embedding-encoder/shared/noop-logger.js'
import {
  type AnalyzeInput,
  type AuditBytesReader,
  type AuditedTrack,
  type AuditTrackReader,
  analyzeTrack,
  qualifiesForFace,
  TrackMediaAuditor,
  type TrackMediaAuditorDeps,
} from '../track-media-audit.js'

function track(over: Partial<AuditedTrack> = {}): AuditedTrack {
  return {
    trackId: 'abcdef123456',
    deviceId: 101,
    className: 'person',
    firstSeen: 0,
    lastSeen: 10_000,
    state: 'moving',
    active: false,
    positions: [
      { timestamp: 0, bbox: { x: 100, y: 100, w: 50, h: 100 } },
      { timestamp: 5_000, bbox: { x: 300, y: 100, w: 50, h: 100 } },
      { timestamp: 10_000, bbox: { x: 600, y: 100, w: 50, h: 100 } },
    ],
    ...over,
  }
}

const media = (kind: MediaFileKind, timestamp: number, sizeBytes = 100): MediaFileInfo => ({
  mediaId: timestamp,
  kind,
  sizeBytes,
  timestamp,
  url: `/m/${timestamp}`,
})

const codes = (input: AnalyzeInput): string[] => analyzeTrack(input).map((f) => f.code)

const base = {
  siblings: [] as AuditedTrack[],
  ffEqualsLf: null,
  enrichment: { face: null, plate: null },
  unverified: [] as string[],
} as const

describe('analyzeTrack — the audit rules', () => {
  it('flags a track with no media at all', () => {
    expect(codes({ ...base, track: track(), media: [] })).toContain('ZERO_MEDIA')
  })
  it('flags the missing contract kinds of a closed track', () => {
    const c = codes({ ...base, track: track(), media: [media('crop', 100)] })
    expect(c).toEqual(
      expect.arrayContaining(['MISSING_FIRSTFRAME', 'MISSING_LASTFRAME', 'MISSING_THUMBNAIL']),
    )
  })
  it('flags a stale lastFrame and captures that stopped early', () => {
    const c = codes({
      ...base,
      track: track(),
      media: [media('firstFrame', 100), media('lastFrame', 3_000), media('thumbnail', 200)],
    })
    expect(c).toEqual(expect.arrayContaining(['LASTFRAME_STALE', 'MEDIA_STOPPED_EARLY']))
  })
  it('a healthy closed track has no media findings', () => {
    const c = codes({
      ...base,
      track: track(),
      media: [media('firstFrame', 100), media('lastFrame', 9_500), media('thumbnail', 5_000)],
    })
    expect(c).not.toContain('ZERO_MEDIA')
    expect(c).not.toContain('MISSING_THUMBNAIL')
    expect(c).not.toContain('LASTFRAME_STALE')
  })
  it('reports unreadable media as unknown, never as absent', () => {
    expect(codes({ ...base, track: track(), media: null })).toEqual(['MEDIA_UNREADABLE'])
  })
  it('flags a bigger in-frame shot that existed after the thumbnail', () => {
    const t = track({
      positions: [
        { timestamp: 0, bbox: { x: 100, y: 100, w: 20, h: 40 } },
        { timestamp: 1_000, bbox: { x: 150, y: 100, w: 20, h: 40 } },
        { timestamp: 5_000, bbox: { x: 300, y: 100, w: 100, h: 200 } },
      ],
    })
    const c = codes({
      ...base,
      track: t,
      media: [media('firstFrame', 0), media('lastFrame', 9_900), media('thumbnail', 500)],
    })
    expect(c).toContain('BEST_SHOT_STALE')
  })
  it('flags first == last, an expected-but-missing face, and a never-confirmed fragment', () => {
    const healthy = [media('firstFrame', 0), media('lastFrame', 9_900), media('thumbnail', 5_000)]
    expect(codes({ ...base, track: track(), media: healthy, ffEqualsLf: true })).toContain(
      'FF_EQ_LF',
    )
    expect(
      codes({
        ...base,
        track: track(),
        media: healthy,
        enrichment: { face: 'missing', plate: null },
      }),
    ).toContain('FACE_EXPECTED_MISSING')
    const frag = track({ lastSeen: 1_000, state: 'entered' })
    expect(codes({ ...base, track: frag, media: [media('crop', 100)] })).toContain(
      'FRAGMENT_SUSPECT',
    )
  })
  it('only probes faces on configured cameras for long enough person tracks', () => {
    expect(qualifiesForFace(track(), new Set([101]))).toBe(true)
    expect(qualifiesForFace(track(), new Set([102]))).toBe(false)
    expect(qualifiesForFace(track({ lastSeen: 1_000 }), new Set([101]))).toBe(false)
  })
})

const logger = createNoopLogger()
const WINDOW = { since: 0, until: 20_000 } as const

const healthyMedia = [media('firstFrame', 0), media('lastFrame', 9_900), media('thumbnail', 5_000)]

function trackReader(
  tracks: readonly AuditedTrack[],
  over: Partial<AuditTrackReader> = {},
): AuditTrackReader {
  return {
    getActiveByTrack: () => null,
    getPersistedByTrackId: async (id) => tracks.find((t) => t.trackId === id) ?? null,
    queryRecent: async () => ({ tracks, nextCursor: null }),
    ...over,
  }
}

const bytesReader: AuditBytesReader = { getBytesById: async () => ({ bytes: Buffer.from('x') }) }

function auditor(
  over: Partial<TrackMediaAuditorDeps> & { tracks?: readonly AuditedTrack[] } = {},
): TrackMediaAuditor {
  return new TrackMediaAuditor({
    trackStore: () => trackReader(over.tracks ?? [track()]),
    mediaBytes: () => bytesReader,
    listTrackMedia: async () => healthyMedia,
    hasFace: async () => true,
    hasPlate: async () => true,
    logger: () => logger,
    ...over,
  })
}

describe('analyzeTrack — a check that could not run is named', () => {
  it('flags UNVERIFIED instead of reading as clean', () => {
    const found = analyzeTrack({
      ...base,
      track: track(),
      media: healthyMedia,
      unverified: ['face gallery probe'],
    })
    expect(found.map((f) => f.code)).toEqual(['UNVERIFIED'])
    expect(found[0]?.detail).toContain('face gallery probe')
  })
})

describe('TrackMediaAuditor — the reads around the rules', () => {
  it('an unknown track is found:false, not a clean track', async () => {
    const out = await auditor({ tracks: [] }).auditTrack({ deviceId: 101, trackId: 'zz' })
    expect(out).toEqual({ deviceId: 101, trackId: 'zz', found: false, findings: [] })
  })

  it('a track of another camera answers as absent', async () => {
    const out = await auditor().auditTrack({ deviceId: 999, trackId: 'abcdef123456' })
    expect(out.found).toBe(false)
  })

  it('a media index that throws is MEDIA_UNREADABLE, never no findings', async () => {
    const out = await auditor({
      listTrackMedia: async () => {
        throw new Error('media store down')
      },
    }).auditTrack({ deviceId: 101, trackId: 'abcdef123456' })
    expect(out.found).toBe(true)
    expect(out.findings.map((f) => f.code)).toEqual(['MEDIA_UNREADABLE'])
  })

  it('unreadable first/last bytes are UNVERIFIED, not "different"', async () => {
    const out = await auditor({
      listTrackMedia: async () => [
        media('firstFrame', 0),
        media('lastFrame', 9_900),
        media('thumbnail', 5_000),
      ],
      mediaBytes: () => ({
        getBytesById: async () => {
          throw new Error('blob gone')
        },
      }),
    }).auditTrack({ deviceId: 101, trackId: 'abcdef123456' })
    expect(out.findings.map((f) => f.code)).toEqual(['UNVERIFIED'])
    expect(out.findings[0]?.detail).toContain('byte comparison')
  })

  it('identical first/last bytes are FF_EQ_LF', async () => {
    const out = await auditor().auditTrack({ deviceId: 101, trackId: 'abcdef123456' })
    expect(out.findings.map((f) => f.code)).toEqual(['FF_EQ_LF'])
  })

  it('a window audit orders findings by code across tracks and counts clean ones', async () => {
    // Listed fragment first, so an unsorted result would put FRAGMENT_SUSPECT first.
    const fragment = track({ trackId: 'frag', lastSeen: 1_000, state: 'entered' })
    const empty = track({ trackId: 'zero' })
    const clean = track({ trackId: 'ok' })
    const mediaOf = (id: string): readonly MediaFileInfo[] =>
      id === 'zero'
        ? []
        : id === 'frag'
          ? [media('firstFrame', 0), media('lastFrame', 900), media('thumbnail', 500)]
          : healthyMedia
    const report = await auditor({
      tracks: [fragment, empty, clean],
      listTrackMedia: async ({ trackId }) => mediaOf(trackId),
      mediaBytes: () => ({ getBytesById: async (id) => ({ bytes: Buffer.from(String(id)) }) }),
    }).auditWindow({ deviceIds: [101], ...WINDOW, maxTracks: 10 })
    const codes = report.findings.map((f) => f.code)
    expect(codes).toEqual(['ZERO_MEDIA', 'FRAGMENT_SUSPECT'])
    expect(report.summary).toEqual({ ZERO_MEDIA: 1, FRAGMENT_SUSPECT: 1 })
    expect(report.tracksAudited).toBe(3)
    expect(report.cleanTracks).toBe(1)
    expect(report.truncated).toBe(false)
  })

  it('maxTracks truncates only when tracks were left unaudited', async () => {
    const two = [track({ trackId: 't1' }), track({ trackId: 't2' })]
    const cut = await auditor({ tracks: two }).auditWindow({
      deviceIds: [101],
      ...WINDOW,
      maxTracks: 1,
    })
    expect(cut).toMatchObject({ tracksAudited: 1, truncated: true })
    const exact = await auditor({ tracks: two }).auditWindow({
      deviceIds: [101],
      ...WINDOW,
      maxTracks: 2,
    })
    expect(exact).toMatchObject({ tracksAudited: 2, truncated: false })
    // The budget is spent, but the next camera has nothing in the window.
    const emptyNext = await auditor({
      trackStore: () =>
        trackReader([], {
          queryRecent: async ({ deviceIds }) => ({
            tracks: deviceIds[0] === 101 ? two : [],
            nextCursor: null,
          }),
        }),
    }).auditWindow({ deviceIds: [101, 102], ...WINDOW, maxTracks: 2 })
    expect(emptyNext).toMatchObject({ tracksAudited: 2, truncated: false })
  })

  it('a listing that hits the page bound is truncated and logged with the camera', async () => {
    const warn = vi.fn()
    const pageForever = trackReader([], {
      queryRecent: async () => ({ tracks: [track()], nextCursor: 'more' }),
    })
    const report = await auditor({
      trackStore: () => pageForever,
      logger: () => ({ ...logger, warn }),
    }).auditWindow({ deviceIds: [101], ...WINDOW, maxTracks: 5000 })
    expect(report.truncated).toBe(true)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('page bound'),
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
  })

  it('an unreadable camera is DEVICE_AUDIT_ERROR, not a clean camera', async () => {
    const bad = await auditor({
      trackStore: () =>
        trackReader([], {
          queryRecent: async () => {
            throw new Error('store down')
          },
        }),
    }).auditWindow({ deviceIds: [101], ...WINDOW, maxTracks: 10 })
    expect(bad.findings.map((f) => f.code)).toEqual(['DEVICE_AUDIT_ERROR'])
    expect(bad.findings[0]?.deviceId).toBe(101)
  })

  it('probes a face only on a configured camera; an unreadable probe is UNVERIFIED', async () => {
    const hasFace = vi.fn(async () => false)
    const a = auditor({
      hasFace,
      listTrackMedia: async () => healthyMedia,
      mediaBytes: () => ({ getBytesById: async (id) => ({ bytes: Buffer.from(String(id)) }) }),
    })
    const withFace = await a.auditWindow({
      deviceIds: [101],
      ...WINDOW,
      faceDevices: [101],
      maxTracks: 10,
    })
    expect(withFace.summary['FACE_EXPECTED_MISSING']).toBe(1)
    hasFace.mockClear()
    await a.auditWindow({ deviceIds: [101], ...WINDOW, maxTracks: 10 })
    expect(hasFace).not.toHaveBeenCalled()
    const unreadable = await auditor({
      hasFace: async () => {
        throw new Error('gallery down')
      },
      mediaBytes: () => ({ getBytesById: async (id) => ({ bytes: Buffer.from(String(id)) }) }),
    }).auditWindow({ deviceIds: [101], ...WINDOW, faceDevices: [101], maxTracks: 10 })
    expect(unreadable.summary['FACE_EXPECTED_MISSING']).toBeUndefined()
    expect(unreadable.summary['UNVERIFIED']).toBe(1)
    expect(unreadable.cleanTracks).toBe(0)
  })
})
