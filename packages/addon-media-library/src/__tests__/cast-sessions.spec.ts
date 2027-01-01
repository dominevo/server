import {
  type CastSession,
  type HubAddressBook,
  type IScopedLogger,
  type LibraryStream,
  type LogExtras,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerAcceptedFormats,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CAST_LOAD_GRACE_MS,
  type CastCaller,
  type CastPlayMediaInput,
  type CastReceiverStatus,
  type CastReceivers,
  type CastSessions,
  type CastSourceItem,
  createCastSessions,
} from '../cast/cast-sessions.js'
import type { ProbeResult } from '../probe.js'

const NOW = 1_700_000_000_000
const ITEM = 'arr-movies:m:7'
const DEVICE = 41
const ANN: CastCaller = { userId: 'ann', isAdmin: false }
const BOB: CastCaller = { userId: 'bob', isAdmin: false }
const VIDEO_URL = '/addon/media-library/link/file/m7?exp=9&sig=v'
const SUBTITLE_URL = '/addon/media-library/link/subtitle/m7/s1?exp=9&sig=s'
const ORIGIN = 'http://192.168.1.9:4000'
const ABSOLUTE_VIDEO = `${ORIGIN}${VIDEO_URL}`
const EXPIRES_AT = NOW + 3 * 60 * 60_000

function stream(
  kind: LibraryStream['kind'],
  codec: string,
  over: Partial<LibraryStream> = {},
): LibraryStream {
  return {
    index: 0,
    kind,
    codec,
    profile: null,
    language: null,
    channels: null,
    bitDepth: null,
    hdr: null,
    width: null,
    height: kind === 'video' ? 1080 : null,
    isDefault: false,
    isForced: false,
    title: null,
    isHearingImpaired: false,
    ...over,
  }
}

const PLAYABLE: ProbeResult = {
  container: 'mp4',
  durationMs: 7_200_000,
  streams: [stream('video', 'h264'), stream('audio', 'aac', { isDefault: true })],
  chapters: [],
}

const ACCEPTED: MediaPlayerAcceptedFormats = {
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac'],
  subtitleFormats: ['webvtt'],
  maxHeight: 1080,
  hdr: false,
}

function book(listenerOrigins: readonly string[] | undefined): HubAddressBook {
  const none = { flagged: null, resolved: null, source: 'none' as const }
  return {
    rows: [],
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'none' },
      notificationTaps: none,
      internal: { flagged: null, resolved: 'https://192.168.1.9:4443', source: 'auto' },
      publicEndpoint: none,
    },
    appLinkHub: null,
    listenerOrigins,
  }
}

interface LoggedEntry {
  readonly level: string
  readonly message: string
  readonly tags: unknown
  readonly meta: unknown
}

class Rig {
  readonly played: CastPlayMediaInput[] = []
  readonly stopped: number[] = []
  readonly controls: string[] = []
  readonly writes: { userId: string; itemId: string; positionMs: number; durationMs: number }[] = []
  readonly logs: LoggedEntry[] = []
  status: CastReceiverStatus | null = null
  statusReads = 0
  statusDelayMs = 0
  sourceFor: (userId: string, itemId: string) => CastSourceItem | null = () => null
  origins: readonly string[] | undefined = [ORIGIN]
  probe: ProbeResult | null = PLAYABLE
  playMediaError: Error | null = null
  seekError: Error | null = null
  readonly manager: CastSessions

  constructor() {
    const record =
      (level: string) =>
      (message: string, extras?: LogExtras): void => {
        this.logs.push({ level, message, tags: extras?.tags, meta: extras?.meta })
      }
    const logger: IScopedLogger = {
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
      child: () => logger,
      withTags: () => logger,
    }
    const receivers: CastReceivers = {
      listPlayers: async () => [
        { deviceId: DEVICE, name: 'Living room', features: ['media-player-accepted-formats'] },
        { deviceId: 99, name: 'Old speaker', features: [] },
      ],
      acceptedFormats: async () => ACCEPTED,
      status: async () => {
        this.statusReads += 1
        if (this.statusDelayMs > 0)
          await new Promise<void>((resolve) => setTimeout(resolve, this.statusDelayMs))
        return this.status
      },
      playMedia: async (input) => {
        if (this.playMediaError !== null) throw this.playMediaError
        this.played.push(input)
      },
      play: async () => {
        this.controls.push('play')
      },
      pause: async () => {
        this.controls.push('pause')
      },
      seek: async (_deviceId, positionMs) => {
        if (this.seekError !== null) throw this.seekError
        this.controls.push(`seek:${String(positionMs)}`)
      },
      stop: async (deviceId) => {
        this.stopped.push(deviceId)
      },
    }
    let n = 0
    this.manager = createCastSessions({
      source: {
        open: async (userId, itemId) => {
          const found = this.sourceFor(userId, itemId)
          return found === null ? null : { ...found, probe: this.probe }
        },
      },
      receivers,
      hubAddresses: async () => book(this.origins),
      progress: {
        write: async (userId, input) => {
          this.writes.push({ userId, ...input })
        },
      },
      logger,
      now: () => Date.now(),
      newId: () => `s${String((n += 1))}`,
    })
  }
}

function playing(position: number, contentId: string | null = ABSOLUTE_VIDEO): CastReceiverStatus {
  return {
    state: 'playing',
    position,
    duration: 7_200_000,
    contentId,
    idleReason: null,
    lastChangedAt: 1,
  }
}

function rig(): Rig {
  return new Rig()
}

function item(): CastSourceItem {
  return {
    title: 'A Movie',
    durationMs: 7_200_000,
    probe: PLAYABLE,
    links: {
      video: VIDEO_URL,
      subtitles: { s1: SUBTITLE_URL },
      expiresAt: EXPIRES_AT,
    },
  }
}

async function started(r: Rig, caller: CastCaller = ANN, takeOver = false): Promise<CastSession> {
  const result = await r.manager.start(caller, {
    itemId: ITEM,
    deviceId: DEVICE,
    positionMs: 90_000,
    subtitleId: 's1',
    ...(takeOver ? { takeOver } : {}),
  })
  if (!result.ok) throw new Error(`start refused: ${result.reason}`)
  return result.session
}

describe('cast sessions', () => {
  let r: Rig
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    r = rig()
    r.sourceFor = () => item()
  })
  afterEach(() => {
    r.manager.dispose()
    vi.useRealTimers()
  })

  it('start sends one playMedia: absolute http url, position, content type, the subtitle link', async () => {
    const session = await started(r)
    expect(r.played).toHaveLength(1)
    expect(r.played[0]).toMatchObject({
      deviceId: DEVICE,
      mediaId: ABSOLUTE_VIDEO,
      startPositionMs: 90_000,
      contentType: 'video/mp4',
      title: 'A Movie',
      subtitles: [{ url: `${ORIGIN}${SUBTITLE_URL}`, format: 'webvtt' }],
      activeSubtitleIndex: 0,
    })
    expect(r.played[0]?.mediaId.startsWith('http://')).toBe(true)
    expect(session).toMatchObject({
      itemId: ITEM,
      deviceId: DEVICE,
      userId: 'ann',
      endedReason: null,
    })
  })

  it('three ticks over 25 s write progress twice, for the STARTER, never the reader', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(r.writes).toHaveLength(2)
    expect(r.writes.every((w) => w.userId === 'ann' && w.itemId === ITEM)).toBe(true)
    expect(await r.manager.get(BOB, { sessionId: session.sessionId })).toBeNull()
    expect(
      await r.manager.get({ userId: 'root', isAdmin: true }, { sessionId: session.sessionId }),
    ).not.toBeNull()
    expect(r.writes.every((w) => w.userId === 'ann')).toBe(true)
    const line = r.logs.find((l) => l.message === 'media-cast progress written')
    expect(line?.tags).toEqual({ deviceId: DEVICE })
    expect(line?.meta).toMatchObject({ itemId: ITEM })
  })

  it('TOGGLE: stop stops the receiver, writes no more, and a second stop is not-found', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(11_000)
    const before = r.writes.length
    const stopped = await r.manager.stop(ANN, { sessionId: session.sessionId })
    expect(stopped).toEqual({ ok: true, positionMs: 100_000 })
    expect(r.stopped).toEqual([DEVICE])
    expect(vi.getTimerCount()).toBe(0)
    const afterStop = r.writes.length
    expect(afterStop).toBe(before + 1)
    r.status = playing(130_000)
    const reads = r.statusReads
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.writes).toHaveLength(afterStop)
    expect(r.statusReads).toBe(reads)
    expect(await r.manager.stop(ANN, { sessionId: session.sessionId })).toEqual({
      ok: false,
      reason: 'not-found',
    })
  })

  it('another user cannot stop a session; its starter can', async () => {
    const session = await started(r)
    expect(await r.manager.stop(BOB, { sessionId: session.sessionId })).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect((await r.manager.list(ANN)).map((s) => s.sessionId)).toEqual([session.sessionId])
    expect(await r.manager.list(BOB)).toEqual([])
  })

  it('a receiver that names the file without its signature is still playing this session', async () => {
    const session = await started(r)
    r.status = playing(100_000, `${ORIGIN}/addon/media-library/link/file/m7`)
    await vi.advanceTimersByTimeAsync(CAST_LOAD_GRACE_MS + 4_000)
    const now = await r.manager.get(ANN, { sessionId: session.sessionId })
    expect(now?.endedReason).toBeNull()
    expect(now?.positionMs).toBe(100_000)
  })

  it('a foreign contentId ends it taken-over and nothing is written after', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(4_000)
    r.status = playing(5_000, 'https://example.test/other.mp4')
    await vi.advanceTimersByTimeAsync(2_000)
    const ended = await r.manager.get(ANN, { sessionId: session.sessionId })
    expect(ended?.endedReason).toBe('taken-over')
    await vi.advanceTimersByTimeAsync(40_000)
    expect(r.writes).toHaveLength(0)
    expect(r.stopped).toEqual([])
  })

  it('an unreadable or off receiver for 60 s ends it receiver-gone', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = {
      state: 'off',
      position: null,
      duration: null,
      contentId: null,
      idleReason: null,
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(58_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBeNull()
    await vi.advanceTimersByTimeAsync(4_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'receiver-gone',
    )
    const second = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = null
    await vi.advanceTimersByTimeAsync(62_000)
    expect((await r.manager.get(ANN, { sessionId: second.sessionId }))?.endedReason).toBe(
      'receiver-gone',
    )
  })

  it('another app on the receiver (state on, no contentId) ends it taken-over, no write', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(4_000)
    r.status = {
      state: 'on',
      position: 3_000,
      duration: 60_000,
      contentId: null,
      idleReason: null,
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(20_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'taken-over',
    )
    expect(r.writes).toHaveLength(0)
  })

  it('a receiver running another app (state on, no contentId) is busy without takeOver', async () => {
    r.status = {
      state: 'on',
      position: 3_000,
      duration: 60_000,
      contentId: null,
      idleReason: null,
      lastChangedAt: 1,
    }
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(r.played).toHaveLength(0)
    const ok = await r.manager.start(ANN, {
      itemId: ITEM,
      deviceId: DEVICE,
      positionMs: 0,
      takeOver: true,
    })
    expect(ok.ok).toBe(true)
  })

  it('a stale status from before the load does not end the new session', async () => {
    const session = await started(r)
    r.status = playing(5_000, 'https://example.test/previous.mp4')
    await vi.advanceTimersByTimeAsync(6_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBeNull()
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = playing(5_000, 'https://example.test/other.mp4')
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'taken-over',
    )
  })

  it('never seeing its own link within 30 s ends it load-failed, logged, no write', async () => {
    const session = await started(r)
    r.status = playing(5_000, 'https://example.test/previous.mp4')
    await vi.advanceTimersByTimeAsync(28_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBeNull()
    await vi.advanceTimersByTimeAsync(4_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'load-failed',
    )
    expect(r.writes).toHaveLength(0)
    const ended = r.logs.filter((l) => l.message === 'media-cast session ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.tags).toEqual({ deviceId: DEVICE })
    expect(ended[0]?.meta).toMatchObject({ reason: 'load-failed' })
  })

  it('idle after playing past 90 % ends it finished, with a final write', async () => {
    const session = await started(r)
    r.status = playing(7_000_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = {
      state: 'idle',
      position: null,
      duration: null,
      contentId: ABSOLUTE_VIDEO,
      idleReason: null,
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'finished',
    )
    expect(r.writes.at(-1)).toMatchObject({ userId: 'ann', positionMs: 7_000_000 })
  })

  it('a receiver that reports FINISHED ends it finished at the full duration, whatever position it last reported', async () => {
    const session = await started(r)
    r.status = playing(1_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = {
      state: 'idle',
      position: null,
      duration: null,
      contentId: ABSOLUTE_VIDEO,
      idleReason: 'finished',
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'finished',
    )
    expect(r.writes.at(-1)).toMatchObject({ userId: 'ann', positionMs: 7_200_000 })
  })

  it('an idle that is not FINISHED, early in the film, still ends it stopped', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = {
      state: 'idle',
      position: null,
      duration: null,
      contentId: ABSOLUTE_VIDEO,
      idleReason: 'stopped',
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'stopped',
    )
    expect(r.writes.at(-1)).toMatchObject({ positionMs: 100_000 })
  })

  it('FINISHED from a status that predates our own link is not ours and ends nothing', async () => {
    const session = await started(r)
    r.status = {
      state: 'idle',
      position: null,
      duration: null,
      contentId: 'https://example.test/previous.mp4',
      idleReason: 'finished',
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(4_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBeNull()
  })

  it('start without an audioTrackIndex passes none to the receiver', async () => {
    await started(r)
    expect(r.played[0]).not.toHaveProperty('audioTrackIndex')
  })

  it('an audioTrackIndex that is not the played stream is refused audio-track, nothing sent', async () => {
    r.probe = {
      ...PLAYABLE,
      streams: [
        stream('video', 'h264'),
        stream('audio', 'ac3', { isDefault: true }),
        stream('audio', 'aac'),
      ],
    }
    expect(
      await r.manager.start(ANN, {
        itemId: ITEM,
        deviceId: DEVICE,
        positionMs: 0,
        audioTrackIndex: 1,
      }),
    ).toEqual({ ok: false, reason: 'audio-track' })
    expect(r.played).toHaveLength(0)
  })

  it('a receiver that is not connected is receiver-unavailable and leaves no session', async () => {
    r.playMediaError = new Error(`${MEDIA_PLAYER_NOT_CONNECTED_MESSAGE} (playMedia)`)
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'receiver-unavailable',
    })
    expect(await r.manager.list(ANN)).toEqual([])
    expect(r.logs.some((l) => l.message === 'media-cast start refused' && l.level === 'info')).toBe(
      true,
    )
  })

  it('any other playMedia failure is rethrown and leaves no session', async () => {
    r.playMediaError = new Error('receiver exploded')
    await expect(
      r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 }),
    ).rejects.toThrow('receiver exploded')
    expect(await r.manager.list(ANN)).toEqual([])
  })

  it('a take-over writes the victim progress once, for the victim, and a foreign one writes nothing', async () => {
    const first = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(r.writes).toHaveLength(0)
    await started(r, BOB, true)
    expect(r.writes).toEqual([
      {
        userId: 'ann',
        itemId: ITEM,
        positionMs: 100_000,
        durationMs: 7_200_000,
        updatedAt: expect.any(Number),
      },
    ])
    expect((await r.manager.get(ANN, { sessionId: first.sessionId }))?.endedReason).toBe(
      'taken-over',
    )
  })

  it('idle after playing before 90 % ends it stopped (the receiver was stopped by hand)', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = {
      state: 'idle',
      position: null,
      duration: null,
      contentId: ABSOLUTE_VIDEO,
      idleReason: null,
      lastChangedAt: 1,
    }
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'stopped',
    )
    expect(r.stopped).toEqual([])
  })

  it('ends link-expired when the link expiry is reached', async () => {
    const session = await started(r)
    r.status = playing(100_000)
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000 + 4_000)
    expect((await r.manager.get(ANN, { sessionId: session.sessionId }))?.endedReason).toBe(
      'link-expired',
    )
  })

  it('a device with a live session is busy; takeOver succeeds and the old session ends taken-over', async () => {
    const first = await started(r)
    const refused = await r.manager.start(BOB, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })
    expect(refused).toEqual({ ok: false, reason: 'busy' })
    expect(r.played).toHaveLength(1)
    const second = await started(r, BOB, true)
    expect(r.played).toHaveLength(2)
    expect((await r.manager.get(ANN, { sessionId: first.sessionId }))?.endedReason).toBe(
      'taken-over',
    )
    expect(second.userId).toBe('bob')
    const targets = await r.manager.listTargets(BOB)
    expect(targets).toEqual([
      {
        deviceId: DEVICE,
        name: 'Living room',
        state: 'unknown',
        awaitingFirstReading: false,
        busy: true,
        sessionId: second.sessionId,
      },
    ])
  })

  it('a TV the hub has not read yet is not shown as off; one that reads off is', async () => {
    const placeholder: CastReceiverStatus = {
      state: 'off',
      position: null,
      duration: null,
      contentId: null,
      idleReason: null,
      lastChangedAt: MEDIA_PLAYER_NOT_READ_AT,
    }
    r.status = placeholder
    expect(await r.manager.listTargets(ANN)).toMatchObject([
      { state: 'unknown', awaitingFirstReading: true },
    ])
    r.status = { ...placeholder, lastChangedAt: 5 }
    expect(await r.manager.listTargets(ANN)).toMatchObject([
      { state: 'off', awaitingFirstReading: false },
    ])
  })

  it('a receiver playing foreign content is busy without takeOver', async () => {
    r.status = playing(5_000, 'https://example.test/other.mp4')
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(r.played).toHaveLength(0)
    const ok = await r.manager.start(ANN, {
      itemId: ITEM,
      deviceId: DEVICE,
      positionMs: 0,
      takeOver: true,
    })
    expect(ok.ok).toBe(true)
  })

  it('a refusal (container) sends nothing to the receiver', async () => {
    r.probe = { ...PLAYABLE, container: 'mkv' }
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'container',
    })
    expect(r.played).toHaveLength(0)
    expect(
      r.logs.some(
        (l) =>
          l.message === 'media-cast start refused' &&
          JSON.stringify(l.tags) === `{"deviceId":${String(DEVICE)}}`,
      ),
    ).toBe(true)
  })

  it('no LAN http origin sends nothing to the receiver', async () => {
    r.origins = ['https://192.168.1.9:4443']
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'no-lan-origin',
    })
    expect(r.played).toHaveLength(0)
  })

  it('an unknown item, or a device that is not a target, is not-found and sends nothing', async () => {
    r.sourceFor = () => null
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'not-found',
    })
    r.sourceFor = () => item()
    expect(await r.manager.start(ANN, { itemId: ITEM, deviceId: 99, positionMs: 0 })).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(r.played).toHaveLength(0)
  })

  it('a respawned manager lists no sessions and writes nothing', async () => {
    await started(r)
    r.status = playing(100_000)
    r.manager.dispose()
    const fresh = rig()
    fresh.sourceFor = () => item()
    fresh.status = playing(100_000)
    expect(await fresh.manager.list({ userId: 'root', isAdmin: true })).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fresh.writes).toHaveLength(0)
    expect(r.writes).toHaveLength(0)
    fresh.manager.dispose()
  })

  it('each end reason is logged once with the device tag', async () => {
    await started(r)
    r.status = playing(5_000)
    await vi.advanceTimersByTimeAsync(2_000)
    r.status = playing(5_000, 'https://example.test/other.mp4')
    await vi.advanceTimersByTimeAsync(10_000)
    const ended = r.logs.filter((l) => l.message === 'media-cast session ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.tags).toEqual({ deviceId: DEVICE })
    expect(ended[0]?.meta).toMatchObject({ reason: 'taken-over', itemId: ITEM })
  })

  it('the follower never overlaps itself: a slow read skips the next tick', async () => {
    await started(r)
    r.status = playing(100_000)
    r.statusDelayMs = 7_000
    r.statusReads = 0
    await vi.advanceTimersByTimeAsync(10_000)
    expect(r.statusReads).toBe(2)
    expect(
      r.logs.some(
        (l) =>
          l.level === 'debug' &&
          l.message === 'media-cast tick skipped, previous read still running',
      ),
    ).toBe(true)
  })

  describe('a receiver that does not go to the requested start', () => {
    const HOUR = 3_600_000
    const idle = (idleReason: CastReceiverStatus['idleReason']): CastReceiverStatus => ({
      state: 'idle',
      position: null,
      duration: null,
      contentId: ABSOLUTE_VIDEO,
      idleReason,
      lastChangedAt: 1,
    })
    async function startedAt(positionMs: number): Promise<string> {
      const result = await r.manager.start(ANN, { itemId: ITEM, deviceId: DEVICE, positionMs })
      if (!result.ok) throw new Error(`start refused: ${result.reason}`)
      return result.session.sessionId
    }
    const held = (): number =>
      r.logs.filter((l) => l.message.startsWith('media-cast progress held')).length

    it('writes nothing, says so once, and stop answers the requested start', async () => {
      const sessionId = await startedAt(HOUR)
      r.status = playing(0)
      await vi.advanceTimersByTimeAsync(4_000)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(40_000)
      expect(r.writes).toEqual([])
      expect(held()).toBe(1)
      // What the film really shows is still told.
      expect((await r.manager.get(ANN, { sessionId }))?.positionMs).toBe(30_000)
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: HOUR })
      expect(r.writes).toEqual([])
    })

    it('stop before the film shows any position answers the requested start', async () => {
      const sessionId = await startedAt(HOUR)
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: HOUR })
      expect(r.writes).toEqual([])
    })

    it('stopped from the remote, taken over or gone: the saved place is left alone', async () => {
      await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      r.status = idle('stopped')
      await vi.advanceTimersByTimeAsync(2_000)
      await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      await started(r, BOB, true)
      expect(r.writes).toEqual([])
    })

    it('stopped from the remote, the ended session answers the requested start to continue from', async () => {
      const sessionId = await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      r.status = idle('stopped')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(await r.manager.get(ANN, { sessionId })).toMatchObject({
        state: 'ended',
        endedReason: 'stopped',
        positionMs: HOUR,
      })
      expect(r.writes).toEqual([])
      // What the receiver really showed stays readable in the log.
      expect(
        r.logs.find((l) => l.message.startsWith('media-cast progress held'))?.meta,
      ).toMatchObject({ positionMs: 30_000, requestedMs: HOUR })
    })

    it('a start past the end of the film is the end of the film', async () => {
      const sessionId = await startedAt(3 * HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(12_000)
      expect(r.writes).toEqual([])
      r.status = playing(7_195_000)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(r.writes.map((w) => w.positionMs)).toEqual([7_195_000])
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: 7_195_000 })
    })

    it('a length only the receiver knows bounds the start as soon as it says it', async () => {
      r.sourceFor = () => ({ ...item(), durationMs: null })
      const sessionId = await startedAt(3 * HOUR)
      r.status = { ...playing(30_000), duration: null }
      await vi.advanceTimersByTimeAsync(2_000)
      r.status = playing(30_000)
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: 7_200_000 })
      expect(r.writes).toEqual([])
    })

    it('a wrong short length from the receiver does not make the start look reached', async () => {
      await startedAt(HOUR)
      r.status = { ...playing(0), duration: 10_000 }
      await vi.advanceTimersByTimeAsync(12_000)
      expect(r.writes).toEqual([])
    })

    it('watched to its end all the same, it counts as watched', async () => {
      await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      r.status = idle('finished')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(r.writes.map((w) => w.positionMs)).toEqual([7_200_000])
    })

    it('watched past the requested start, it is saved again', async () => {
      const sessionId = await startedAt(HOUR)
      r.status = playing(HOUR - 60_000)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(r.writes).toEqual([])
      r.status = playing(HOUR + 1_000)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(r.writes.map((w) => w.positionMs)).toEqual([HOUR + 1_000])
      // Once there, going back is the person's own doing.
      r.status = playing(60_000)
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: 60_000 })
      expect(r.writes.at(-1)?.positionMs).toBe(60_000)
    })

    it('a start that lands a little early on a key frame was taken', async () => {
      await startedAt(HOUR)
      r.status = playing(HOUR - 9_000)
      await vi.advanceTimersByTimeAsync(12_000)
      expect(r.writes[0]?.positionMs).toBe(HOUR - 9_000)
    })

    it('a place the person goes to replaces the requested start once the receiver is there', async () => {
      const sessionId = await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      await r.manager.control(ANN, { sessionId, action: 'seek', positionMs: 600_000 })
      await vi.advanceTimersByTimeAsync(12_000)
      expect(r.writes).toEqual([])
      r.status = playing(600_000)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(r.writes.map((w) => w.positionMs)).toEqual([600_000])
    })

    it('a seek the receiver refuses changes nothing', async () => {
      const sessionId = await startedAt(HOUR)
      r.status = playing(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      r.seekError = new Error('no seek')
      expect(
        await r.manager.control(ANN, { sessionId, action: 'seek', positionMs: 600_000 }),
      ).toEqual({ ok: false })
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: HOUR })
      expect(r.writes).toEqual([])
    })

    it('a start at the beginning is saved from its first position', async () => {
      const sessionId = await startedAt(0)
      r.status = playing(5_000)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(await r.manager.stop(ANN, { sessionId })).toEqual({ ok: true, positionMs: 5_000 })
      expect(r.writes.map((w) => w.positionMs)).toEqual([5_000])
    })
  })

  it('control seek needs a position; play, pause and seek reach the receiver', async () => {
    const session = await started(r)
    expect(await r.manager.control(ANN, { sessionId: session.sessionId, action: 'seek' })).toEqual({
      ok: false,
    })
    expect(await r.manager.control(ANN, { sessionId: session.sessionId, action: 'pause' })).toEqual(
      { ok: true },
    )
    expect(await r.manager.control(BOB, { sessionId: session.sessionId, action: 'pause' })).toEqual(
      { ok: false },
    )
    expect(
      await r.manager.control(ANN, {
        sessionId: session.sessionId,
        action: 'seek',
        positionMs: 5_000,
      }),
    ).toEqual({ ok: true })
    expect(await r.manager.control(ANN, { sessionId: session.sessionId, action: 'play' })).toEqual({
      ok: true,
    })
    expect(r.controls).toEqual(['pause', 'seek:5000', 'play'])
  })

  it('dispose clears every timer', async () => {
    await started(r)
    r.manager.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})
