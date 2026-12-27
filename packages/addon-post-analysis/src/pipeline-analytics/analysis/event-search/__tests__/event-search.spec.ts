/**
 * `searchEvents` (planning#1392): the bounded search over tracks and events. Each rule has a case
 * that fails without it: the zone and text filters, the cut at `limit` that is counted, the scan
 * bound that says the window held more, an unreadable read that is `null` with a reason (never an
 * empty list), links from the address palette only.
 */
import { describe, expect, it } from 'vitest'
import {
  EVENT_SEARCH_MAX_LIMIT,
  EVENT_SEARCH_MAX_WINDOW_MINUTES,
  EVENT_SEARCH_SCAN,
} from '@dominevo/types'
import {
  eventSearchTrackMatches,
  searchEvents,
  type EventSearchPorts,
  type SearchedTrack,
} from '../run.js'

const NOW = 1_800_000_000_000

function row(id: string, extra: Partial<SearchedTrack> = {}): SearchedTrack {
  return {
    trackId: id,
    deviceId: 7,
    className: 'person',
    firstSeen: NOW - 120_000,
    lastSeen: NOW - 60_000,
    ...extra,
  }
}

interface Fake {
  readonly ports: EventSearchPorts
  readonly trackCalls: {
    deviceIds: number[]
    classes?: string[]
    excludeSources?: string[]
    limit: number
    since: number
    until: number
  }[]
  readonly eventCalls: { deviceId: number; limit: number; classFilter?: string }[]
  readonly logged: { part: string; deviceId: number | undefined; message: string }[]
}

function fake(
  over: Partial<EventSearchPorts> = {},
  tracks: readonly SearchedTrack[] = [row('t1'), row('t2', { zonesVisited: ['Driveway'] })],
): Fake {
  const trackCalls: Fake['trackCalls'] = []
  const eventCalls: Fake['eventCalls'] = []
  const logged: Fake['logged'] = []
  const ports: EventSearchPorts = {
    listCameras: async () => [
      { id: 7, name: 'Front', disabled: false },
      { id: 8, name: 'Back', disabled: false },
      { id: 9, name: 'Garage', disabled: true },
    ],
    listRecentTracks: async (q) => {
      trackCalls.push({ ...q })
      return { tracks, nextCursor: null }
    },
    getObjectEvents: async (q) => {
      eventCalls.push({ ...q })
      return [{ id: 1, timestamp: NOW - 1000, className: 'person', trackId: 't1' }]
    },
    readAddresses: async () => ({
      roles: { appConnections: { resolved: ['https://hub.example'] } },
    }),
    logFailure: (part, deviceId, message) => logged.push({ part, deviceId, message }),
    ...over,
  }
  return { ports, trackCalls, eventCalls, logged }
}

describe('searchEvents', () => {
  it('searches every ENABLED camera when no camera is named', async () => {
    const f = fake()
    await searchEvents(f.ports, {}, NOW)
    expect(f.trackCalls[0]?.deviceIds).toEqual([7, 8])
  })

  it('bounds the window and the scan, and says the window held more than was scanned', async () => {
    const f = fake({
      listRecentTracks: async (q) => {
        f.trackCalls.push({ ...q })
        return { tracks: [row('t1')], nextCursor: 'more' }
      },
    })
    const out = await searchEvents(f.ports, { windowMinutes: 10 }, NOW)
    expect(f.trackCalls[0]?.limit).toBe(EVENT_SEARCH_SCAN)
    expect(f.trackCalls[0]?.since).toBe(NOW - 10 * 60_000)
    expect(out.moreTracksAvailable).toBe(true)
    const none = await searchEvents(fake().ports, {}, NOW)
    expect(none.moreTracksAvailable).toBe(false)
  })

  it('leaves out the origins named, in the read itself so that its counts are right', async () => {
    const f = fake()
    await searchEvents(f.ports, { excludeSources: ['sensor', 'audio'] }, NOW)
    await searchEvents(f.ports, {}, NOW)
    expect(f.trackCalls.map((call) => call.excludeSources)).toEqual([
      ['sensor', 'audio'],
      undefined,
    ])
  })

  it('clamps an over-long window to the maximum', async () => {
    const f = fake()
    await searchEvents(f.ports, { windowMinutes: EVENT_SEARCH_MAX_WINDOW_MINUTES * 4 }, NOW)
    expect(f.trackCalls[0]?.since).toBe(NOW - EVENT_SEARCH_MAX_WINDOW_MINUTES * 60_000)
  })

  it('filters by zone substring and by free text over id, class, zones and camera name', async () => {
    const f = fake()
    const zone = await searchEvents(f.ports, { zone: 'drive' }, NOW)
    expect(zone.tracks?.map((t) => t.trackId)).toEqual(['t2'])
    const byName = await searchEvents(f.ports, { text: 'front' }, NOW)
    expect(byName.tracks).toHaveLength(2)
    const none = await searchEvents(f.ports, { text: 'garage' }, NOW)
    expect(none.tracks).toEqual([])
  })

  it('cuts at the limit and counts the matches it left out', async () => {
    const many = Array.from({ length: 30 }, (_, i) => row(`t${i}`))
    const out = await searchEvents(fake({}, many).ports, { limit: 5 }, NOW)
    expect(out.tracks).toHaveLength(5)
    expect(out.tracksTruncated).toBe(25)
    const big = await searchEvents(fake({}, many).ports, { limit: EVENT_SEARCH_MAX_LIMIT * 3 }, NOW)
    expect(big.tracks).toHaveLength(30)
  })

  it('the camera list failing is null tracks with a reason when no camera was named', async () => {
    const out = await searchEvents(
      fake({
        listCameras: async () => {
          throw new Error('registry down')
        },
      }).ports,
      {},
      NOW,
    )
    expect(out.tracks).toBeNull()
    expect(out.unavailable['cameras']).toBe('failed')
    expect(out.moreTracksAvailable).toBeNull()
  })

  it('a named camera is still searched when the camera list failed, with no names', async () => {
    const f = fake({
      listCameras: async () => {
        throw new Error('registry down')
      },
    })
    const out = await searchEvents(f.ports, { deviceId: 7 }, NOW)
    expect(f.trackCalls[0]?.deviceIds).toEqual([7])
    expect(out.tracks?.[0]?.deviceName).toBeNull()
    expect(out.unavailable['cameras']).toBe('failed')
  })

  it('a track read that failed is null with its reason, never an empty list', async () => {
    const out = await searchEvents(
      fake({
        listRecentTracks: async () => {
          throw new Error('page read failed')
        },
      }).ports,
      { deviceId: 7 },
      NOW,
    )
    expect(out.tracks).toBeNull()
    expect(out.unavailable['tracks']).toBe('failed')
  })

  it("reads a single camera's object events and says when they filled the limit", async () => {
    const f = fake()
    const out = await searchEvents(f.ports, { deviceId: 7, className: 'person', limit: 1 }, NOW)
    expect(f.eventCalls[0]).toMatchObject({ deviceId: 7, limit: 1, classFilter: 'person' })
    expect(out.events).toMatchObject({ state: 'read', mayBeCut: true })
    const wide = await searchEvents(f.ports, { deviceId: 7 }, NOW)
    expect(wide.events).toMatchObject({ state: 'read', mayBeCut: false })
    const fleet = await searchEvents(f.ports, {}, NOW)
    expect(fleet.events).toEqual({ state: 'not-asked' })
    const two = await searchEvents(f.ports, { deviceIds: [7, 8] }, NOW)
    expect(two.events).toEqual({ state: 'not-asked' })
  })

  it('never returns a track, id or link of a camera that was not named', async () => {
    const f = fake({}, [row('mine'), row('other', { deviceId: 99 })])
    const out = await searchEvents(f.ports, { deviceId: 7 }, NOW)
    expect(out.tracks?.map((t) => t.trackId)).toEqual(['mine'])
    expect(JSON.stringify(out)).not.toContain('/devices/99')
  })

  it('an object-event read that failed is null with a reason', async () => {
    const out = await searchEvents(
      fake({
        getObjectEvents: async () => {
          throw new Error('events down')
        },
      }).ports,
      { deviceId: 7 },
      NOW,
    )
    expect(out.events).toEqual({ state: 'failed', reason: 'failed' })
    expect(out.unavailable['events']).toBe('failed')
  })

  it('a failed read returns a fixed code, never the raw message, and logs the message with the device', async () => {
    const secret = 'ECONNREFUSED node-7 /data/addons/x token=abc'
    const f = fake({
      getObjectEvents: async () => {
        throw new Error(secret)
      },
      listCameras: async () => {
        throw new Error('request timed out for device 12')
      },
      readAddresses: async () => {
        throw new Error('addr failure at 10.0.0.9')
      },
    })
    const out = await searchEvents(f.ports, { deviceId: 7 }, NOW)
    expect(out.events).toEqual({ state: 'failed', reason: 'unavailable' })
    expect(out.unavailable['cameras']).toBe('timeout')
    const shown = JSON.stringify(out)
    for (const leak of ['node-7', '/data/addons', 'token=abc', 'device 12', '10.0.0.9'])
      expect(shown).not.toContain(leak)
    expect(f.logged).toContainEqual({ part: 'events', deviceId: 7, message: secret })
  })

  it('links come from the palette; no usable address is null links with the reason', async () => {
    const ok = await searchEvents(fake().ports, { deviceId: 7 }, NOW)
    expect(ok.tracks?.[0]?.links.admin).toBe('https://hub.example/devices/7')
    expect(ok.events.state === 'read' ? ok.events.items[0]?.links.viewer : null).toContain(
      'https://hub.example',
    )
    const loop = await searchEvents(
      fake({
        readAddresses: async () => ({
          roles: { appConnections: { resolved: ['http://localhost:4443'] } },
        }),
      }).ports,
      { deviceId: 7 },
      NOW,
    )
    expect(loop.tracks?.[0]?.links).toEqual({ admin: null, viewer: null })
    expect(loop.linksUnavailable).toMatch(/no non-loopback address/)
  })
})

describe('eventSearchTrackMatches', () => {
  it('matches a zone case-insensitively and needs every given filter', () => {
    const t = row('abc', { zonesVisited: ['Driveway'], classes: ['person', 'dog'] })
    expect(eventSearchTrackMatches(t, null, { zone: 'DRIVE' })).toBe(true)
    expect(eventSearchTrackMatches(t, null, { zone: 'porch' })).toBe(false)
    expect(eventSearchTrackMatches(t, null, { text: 'dog', zone: 'porch' })).toBe(false)
    expect(eventSearchTrackMatches(t, 'Front door', { text: 'front' })).toBe(true)
  })

  it('scans exactly the named cameras (deviceId and deviceIds united, once) and never the fleet', async () => {
    const f = fake()
    await searchEvents(f.ports, { deviceId: 7, deviceIds: [7, 8] }, NOW)
    expect(f.trackCalls[0]?.deviceIds).toEqual([7, 8])
    expect(f.eventCalls).toHaveLength(0)
    const one = fake()
    await searchEvents(one.ports, { deviceIds: [8] }, NOW)
    expect(one.trackCalls[0]?.deviceIds).toEqual([8])
    expect(one.eventCalls.map((c) => c.deviceId)).toEqual([8])
  })
})
