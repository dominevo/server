/**
 * `getTimelineAudit` (planning#1392): per-event media presence with a reason, recording coverage
 * against event spans, a per-camera summary and a paged failing list. Ports answer only what the
 * real read path asks for.
 */
import { describe, expect, it } from 'vitest'
import { gapsWithEvents, judgeCoverage, mediaProblem, mergeIntervals } from '../coverage.js'
import { type TimelineAuditPorts, type TimelineTrack, timelineAudit } from '../run.js'

const NOW = 1_800_000_000_000
const MIN = 60_000

function track(
  id: string,
  ageMin: number,
  durMin: number,
  extra: Partial<TimelineTrack> = {},
): TimelineTrack {
  return {
    trackId: id,
    deviceId: 7,
    className: 'person',
    source: 'pipeline',
    firstSeen: NOW - ageMin * MIN,
    lastSeen: NOW - (ageMin - durMin) * MIN,
    active: false,
    ...extra,
  }
}

const MEDIA: Record<string, string[] | Error> = {
  'full-track-00000': ['thumbnail', 'keyFrame', 'firstFrame', 'lastFrame'],
  'nolast-track-0000': ['thumbnail', 'firstFrame'],
  'zero-track-000000': [],
  'broken-track-0000': new Error('boom'),
}

interface Fake {
  readonly ports: TimelineAuditPorts
  readonly mediaCalls: string[]
}

function fake(
  opts: { recordingRead?: 'read' | 'unreadable'; onMedia?: () => Promise<void> } = {},
): Fake {
  const mediaCalls: string[] = []
  const tracks = [
    track('full-track-00000', 100, 1),
    track('nolast-track-0000', 65, 1),
    track('zero-track-000000', 60, 1),
    track('broken-track-0000', 40, 1),
    track('open-track-00000', 10, 2, { active: true }),
    track('synth-track-0000', 50, 1, { source: 'sensor' }),
    track('audio-track-0000', 45, 1, { source: 'audio' }),
  ]
  const ports: TimelineAuditPorts = {
    // pages of three, to prove the cursor is followed
    listRecentTracks: async (q) => {
      const from = q.cursor === undefined ? 0 : Number(q.cursor)
      const page = tracks.slice(from, from + 3)
      const end = from + page.length
      return { tracks: page, nextCursor: end < tracks.length ? String(end) : null }
    },
    listTrackMedia: async (q) => {
      mediaCalls.push(q.trackId)
      await opts.onMedia?.()
      const kinds = MEDIA[q.trackId]
      if (kinds instanceof Error) throw kinds
      return (kinds ?? []).map((kind, i) => ({ mediaId: i, kind, sizeBytes: 100, timestamp: NOW }))
    },
    listSources: async () => [{ source: 'dominevo', addonId: 'recorder', label: 'Dominevo' }],
    getAvailability: async () => ({
      deviceId: 7,
      read: opts.recordingRead ?? 'read',
      // footage from 110 to 70 min ago, then 50 to 0 min ago: a 20 min gap holding two events
      ranges: [
        { profile: 'high', startMs: NOW - 110 * MIN, endMs: NOW - 70 * MIN },
        { profile: 'high', startMs: NOW - 50 * MIN, endMs: NOW },
      ],
      profilesWithFootage: ['high'],
    }),
  }
  return { ports, mediaCalls }
}

describe('pure coverage and media rules', () => {
  it('merges touching intervals', () => {
    expect(
      mergeIntervals([
        { start: 10, end: 20 },
        { start: 0, end: 10 },
        { start: 30, end: 40 },
      ]),
    ).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ])
  })

  it('names why a span is not covered', () => {
    const ranges = [{ start: 100_000, end: 200_000 }]
    expect(judgeCoverage({ start: 120_000, end: 130_000 }, ranges)).toEqual({ covered: true })
    expect(judgeCoverage({ start: 10_000, end: 20_000 }, ranges)).toMatchObject({
      reason: 'before-first-segment',
    })
    expect(judgeCoverage({ start: 300_000, end: 310_000 }, ranges)).toMatchObject({
      reason: 'after-last-segment',
    })
    expect(judgeCoverage({ start: 190_000, end: 260_000 }, ranges)).toMatchObject({ reason: 'gap' })
    expect(judgeCoverage({ start: 1, end: 5_000 }, [])).toMatchObject({
      reason: 'no-recording-at-all',
    })
  })

  it('reports only gaps that hold an event and are long enough', () => {
    const ranges = [
      { start: 0, end: 100 },
      { start: 1_000, end: 2_000 },
      { start: 5_000, end: 6_000 },
    ]
    const gaps = gapsWithEvents(ranges, [{ start: 500, end: 600 }], 500)
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toMatchObject({ start: 100, end: 1_000, events: 1 })
  })

  it('distinguishes zero media, a missing kind, an empty row and an unreadable index', () => {
    const req = ['thumbnail', 'firstFrame', 'lastFrame'] as const
    expect(mediaProblem({ kinds: new Set(), empty: new Set() }, req)).toMatchObject({
      reason: expect.stringContaining('zero media'),
    })
    expect(
      mediaProblem({ kinds: new Set(['thumbnail', 'firstFrame']), empty: new Set() }, req),
    ).toMatchObject({
      missing: ['lastFrame'],
      reason: expect.stringContaining('never captured'),
    })
    expect(mediaProblem({ kinds: new Set(req), empty: new Set(['thumbnail']) }, req)).toMatchObject(
      {
        missing: ['thumbnail'],
        reason: expect.stringContaining('0 bytes'),
      },
    )
    expect(mediaProblem({ kinds: null, empty: new Set() }, req)).toMatchObject({
      kind: 'media-unreadable',
    })
    expect(mediaProblem({ kinds: new Set(req), empty: new Set() }, req)).toBeNull()
  })
})

describe('timelineAudit', () => {
  it('summarises a camera and lists the failing events with kind and reason', async () => {
    const { ports, mediaCalls } = fake()
    const out = await timelineAudit(ports, { deviceIds: [7], days: 1 }, NOW)
    const cam = out.cameras[0]
    // sensor-derived and audio tracks are not events; every cursor page was followed
    expect(cam?.events).toBe(5)
    expect(cam?.open).toBe(1)
    expect(cam?.error).toBeNull()
    expect(cam?.media).toMatchObject({ checked: 4, unreadable: 1, completePct: 33.3 })
    expect(cam?.recording).toMatchObject({ read: true, eventsCovered: 3, eventsUncovered: 2 })
    const rec = cam?.recording
    expect(rec?.read === true ? rec.gapsWithEvents : []).toHaveLength(1)
    const byId = Object.fromEntries(out.failing.events.map((e) => [e.fullTrackId, e.problems]))
    expect(byId['nolast-track-0000']).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'media', missing: ['lastFrame'] })]),
    )
    expect(
      byId['zero-track-000000']?.some((p) => p.kind === 'media' && p.reason.includes('zero media')),
    ).toBe(true)
    expect(byId['broken-track-0000']?.some((p) => p.kind === 'media-unreadable')).toBe(true)
    expect(
      byId['nolast-track-0000']?.some((p) => p.kind === 'recording' && p.reason === 'gap'),
    ).toBe(true)
    expect(byId['full-track-00000']).toBeUndefined()
    expect(mediaCalls).toHaveLength(4)
  })

  it('pages the failing list', async () => {
    const { ports } = fake()
    const first = await timelineAudit(ports, { deviceIds: [7], limit: 1 }, NOW)
    expect(first.failing.returned).toBe(1)
    expect(first.failing.nextOffset).toBe(1)
    const last = await timelineAudit(
      ports,
      { deviceIds: [7], limit: 1, offset: first.failing.total - 1 },
      NOW,
    )
    expect(last.failing.nextOffset).toBeNull()
  })

  it('says coverage is unknown, not zero, when the recorder is unreadable', async () => {
    const out = await timelineAudit(
      fake({ recordingRead: 'unreadable' }).ports,
      { deviceIds: [7] },
      NOW,
    )
    expect(out.cameras[0]?.recording).toMatchObject({ read: false })
    expect(out.failing.events.flatMap((e) => e.problems).some((p) => p.kind === 'recording')).toBe(
      false,
    )
  })

  it('names a camera whose events could not be read instead of reporting it clean', async () => {
    const { ports } = fake()
    const out = await timelineAudit(
      {
        ...ports,
        listRecentTracks: async () => {
          throw new Error('store down')
        },
      },
      { deviceIds: [7] },
      NOW,
    )
    expect(out.cameras[0]).toMatchObject({
      error: 'store down',
      events: null,
      media: null,
      recording: null,
    })
  })

  it('bounds the events read per camera', async () => {
    const out = await timelineAudit(fake().ports, { deviceIds: [7], maxEventsPerCamera: 3 }, NOW)
    expect(out.cameras[0]).toMatchObject({ events: 3, eventsTruncated: true })
  })

  it('reads the media index with a small concurrency limit, not one by one or all at once', async () => {
    let inFlight = 0
    let peak = 0
    const { ports } = fake({
      onMedia: async () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 5))
        inFlight -= 1
      },
    })
    await timelineAudit(ports, { deviceIds: [7], days: 1 }, NOW)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
  })
})
