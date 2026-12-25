/**
 * A DLNA device under the media library's own cast sessions: the two addons never import each other,
 * so the fit between what one publishes and what the other compares is proved here, with the real
 * session manager, the real device and a renderer over real HTTP.
 */
import type { HubAddressBook } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type CastProgressWrite,
  type CastSessions,
  createCastSessions,
} from '../../packages/addon-media-library/src/cast/cast-sessions.ts'
import { FakeRenderer } from '../../packages/addon-provider-dlna/src/__tests__/support/fake-renderer.ts'
import {
  configOf,
  type Rig,
  recordingLogger,
  rig,
} from '../../packages/addon-provider-dlna/src/__tests__/support/rig.ts'
import { until } from '../../packages/addon-provider-dlna/src/__tests__/support/until.ts'

const ANN = { userId: 'ann', isAdmin: false }
const HOUR = 3_600_000
const NOBODY = { flagged: null, resolved: null, source: 'none' as const }
const BOOK: HubAddressBook = {
  rows: [],
  roles: {
    appConnections: { flagged: [], resolved: [], source: 'none' },
    notificationTaps: NOBODY,
    internal: { flagged: null, resolved: 'https://192.168.1.9:4443', source: 'auto' },
    publicEndpoint: NOBODY,
  },
  appLinkHub: null,
  listenerOrigins: ['http://192.168.1.9:4000'],
}
const TRACK = {
  index: 0,
  profile: null,
  language: null,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  isDefault: true,
  isForced: false,
}

function library(r: Rig, writes: CastProgressWrite[], codec: string): CastSessions {
  const { player } = r
  return createCastSessions({
    source: {
      open: async (userId) => ({
        title: 'Film',
        durationMs: 7_200_000,
        probe: {
          container: 'mp4',
          durationMs: 7_200_000,
          chapters: [],
          streams: [
            { ...TRACK, kind: 'video', codec, height: 1080 },
            { ...TRACK, kind: 'audio', codec: 'aac', height: null },
          ],
        },
        // Signed for the person, as the library signs it: another person, another query.
        links: {
          video: `/addon/media-library/link/file/m7?u=${userId}&exp=9&sig=secret-${userId}`,
          subtitles: {},
          expiresAt: Date.now() + HOUR,
        },
      }),
    },
    receivers: {
      listPlayers: async () => [{ deviceId: 41, name: 'TV', features: r.device.features }],
      acceptedFormats: async (deviceId) => {
        const formats = await player.getAcceptedFormats?.({ deviceId })
        if (formats === undefined) throw new Error('no formats')
        return formats
      },
      status: async () => r.slice(),
      playMedia: async (input) => {
        await player.playMedia?.({ ...input, subtitles: [...input.subtitles] })
      },
      play: async (deviceId) => player.play({ deviceId }),
      pause: async (deviceId) => player.pause({ deviceId }),
      seek: async (deviceId, position) => player.seek?.({ deviceId, position }),
      stop: async (deviceId) => player.stop?.({ deviceId }),
    },
    hubAddresses: async () => BOOK,
    progress: { write: async (_userId, write) => void writes.push(write) },
    logger: recordingLogger([]),
    now: () => Date.now(),
  })
}

describe('a DLNA renderer under the media library', () => {
  let tv: FakeRenderer
  let r: Rig
  let sessions: CastSessions
  let writes: CastProgressWrite[]

  async function setup(codec = 'h264'): Promise<void> {
    tv = await new FakeRenderer().on()
    r = rig(configOf(tv))
    writes = []
    sessions = library(r, writes, codec)
    await r.device.onActivate()
    await until('the first reading', () => r.slice().state === 'idle')
  }
  beforeEach(() => setup())
  afterEach(async () => {
    sessions.dispose()
    await r.device.removeDevice()
    await tv.off()
  })

  async function started(): Promise<string> {
    const result = await sessions.start(ANN, { itemId: 'm7', deviceId: 41, positionMs: HOUR })
    if (!result.ok) throw new Error(result.reason)
    const { sessionId } = result.session
    let state = ''
    for (let i = 0; i < 100 && state !== 'playing'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      state = (await sessions.get(ANN, { sessionId }))?.state ?? ''
    }
    expect(state).toBe('playing')
    return sessionId
  }
  async function ended(sessionId: string): Promise<string | null> {
    for (let i = 0; i < 100; i += 1) {
      const session = await sessions.get(ANN, { sessionId })
      if (session?.state === 'ended') return session.endedReason
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return null
  }

  it('is recognised as playing the session’s own film from its position, and as finished', async () => {
    const sessionId = await started()
    expect(tv.uri).toContain('sig=secret-ann')
    expect(JSON.stringify(r.slice())).not.toContain('secret')
    expect((await sessions.get(ANN, { sessionId }))?.positionMs).toBeGreaterThanOrEqual(HOUR)
    tv.positionMs = 7_199_000
    await until('the end', () => (r.slice().position ?? 0) >= 7_199_000)
    tv.stops()
    expect(await ended(sessionId)).toBe('finished')
    expect(writes.at(-1)?.positionMs).toBe(7_200_000)
  }, 20_000)

  it('stopped from the remote keeps the place the film had reached, not the zero the TV reports', async () => {
    const sessionId = await started()
    tv.stops()
    expect(await ended(sessionId)).toBe('stopped')
    expect(writes).toHaveLength(1)
    // The film moved on for the few seconds of this test.
    expect(writes[0]?.positionMs).toBeGreaterThanOrEqual(HOUR)
    expect(writes[0]?.positionMs).toBeLessThan(HOUR + 30_000)
  }, 20_000)

  it.each([
    ['refuses the seek', { noSeek: true }],
    ['takes the seek and stays at the beginning', { ignoresSeek: true }],
  ])(
    'a TV that %s does not cost the person their place',
    async (_how, options) => {
      tv.options = options
      const sessionId = await started()
      await until('it plays from the start', () => (r.slice().position ?? HOUR) < HOUR)
      expect((await sessions.get(ANN, { sessionId }))?.positionMs).toBeLessThan(HOUR)
      expect(await sessions.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: HOUR })
      expect(writes).toEqual([])
    },
    20_000,
  )

  it('another sender’s film ends the session as taken over and writes nothing', async () => {
    const sessionId = await started()
    tv.playsForeign('http://192.0.2.50/other.mp4')
    expect(await ended(sessionId)).toBe('taken-over')
    expect(writes).toEqual([])
  }, 20_000)

  it('a TV somebody else is using is busy, even when nobody looked since it began', async () => {
    tv.playsForeign('http://192.0.2.50/other.mp4')
    expect(await sessions.start(ANN, { itemId: 'm7', deviceId: 41, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(tv.count('SetAVTransportURI')).toBe(0)
  })

  it('a film the TV cannot play is refused before anything is sent', async () => {
    sessions.dispose()
    sessions = library(r, writes, 'hevc')
    expect(await sessions.start(ANN, { itemId: 'm7', deviceId: 41, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'video-codec',
    })
    expect(tv.count('SetAVTransportURI')).toBe(0)
  })

  it('a TV that is off is unavailable', async () => {
    await tv.off()
    expect(await sessions.start(ANN, { itemId: 'm7', deviceId: 41, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'receiver-unavailable',
    })
  })
})
