import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, get as httpGet, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAddonDataPlaneFacility, proxyToUpstream } from '@dominevo/server/system'
import type { AddonDataPlaneEndpoint, MediaConversionSource } from '@dominevo/types'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ANSWER_MAX_AGE_MS } from '../access.js'
import type { FilmReader } from '../conversion.js'
import type { DiskSpace } from '../disk-budget.js'
import { readFilm } from '../runner.js'
import {
  MAX_AGE_MS,
  type SessionsDeps,
  SLEEP_MS,
  SLOT_SILENCE_MS,
  StreamSessions,
} from '../sessions.js'
import { createStreamPlaneHandler, HUB_PLANE_BASE } from '../stream-plane.js'
import { extractSubtitles } from '../subtitle-runner.js'
import {
  FFMPEG,
  type Film,
  makeFilm,
  planOf,
  REAL_FFMPEG,
  type RecordingLogger,
  recordingLogger,
  shownTimes,
  until,
} from './fixtures.js'

const GB = 1024 ** 3
const SLOTS = 4

describe('a stream, through the real proxy of the hub and the real ffmpeg', REAL_FFMPEG, () => {
  let films: string
  let film: Film
  let heavy: Film
  /** Undefined = the production deadline; only the stalled player's spec shortens it. */
  let writeDeadlineMs: number | undefined
  let dir: string
  let logger: RecordingLogger
  let clock: number
  let source: () => Promise<MediaConversionSource>
  let asked: number
  let space: DiskSpace | null
  let enabled: boolean
  let detectionBusy: boolean
  let children: number
  let sessions: StreamSessions
  let hub: Server
  let port: number
  let dispose: () => Promise<void>

  beforeAll(() => {
    films = mkdtempSync(join(tmpdir(), 'convert-plane-films-'))
    film = makeFilm(films, 'h264', { seconds: 200 })
    heavy = makeFilm(films, 'h264', { name: 'heavy', seconds: 24, kbps: 24_000 })
  }, 240_000)
  afterAll(() => rmSync(films, { recursive: true, force: true }))

  const visible = (of: Film): MediaConversionSource => {
    const { size, mtimeMs } = planOf(of)
    return { state: 'visible', path: of.path, size, mtimeMs }
  }

  beforeEach(async () => {
    dir = join(mkdtempSync(join(tmpdir(), 'convert-plane-')), 'sessions')
    logger = recordingLogger()
    clock = 1_700_000_000_000
    asked = 0
    children = 0
    writeDeadlineMs = undefined
    enabled = true
    detectionBusy = false
    space = { freeBytes: 500 * GB, totalBytes: 1000 * GB }
    source = async () => visible(film)
    const read: FilmReader = async function* (job, signal) {
      children += 1
      try {
        yield* readFilm({ ffmpegPath: FFMPEG }, job, signal)
      } finally {
        children -= 1
      }
    }
    const deps: SessionsDeps = {
      source: () => {
        asked += 1
        return source()
      },
      read,
      readSubtitles: (job, signal) => extractSubtitles({ ffmpegPath: FFMPEG }, job, signal),
      enabled: () => enabled,
      maxConversions: () => SLOTS,
      maxEncodes: () => SLOTS,
      detectionBusy: () => detectionBusy,
      folder: () => dir,
      space: async () => space,
      addressOf: (token) => `${HUB_PLANE_BASE}/stream/${token}`,
      logger,
      now: () => clock,
      settleMs: 40,
      holdMs: 5_000,
    }
    sessions = new StreamSessions(deps)

    const endpoints: AddonDataPlaneEndpoint[] = []
    const facility = createAddonDataPlaneFacility({
      addonId: 'media-transcode',
      logger,
      sink: { set: (_id, eps) => endpoints.splice(0, endpoints.length, ...eps) },
    })
    dispose = () => facility.dispose()
    await facility.dataPlane.serve({
      prefix: 'stream',
      access: 'public',
      handler: (req, res) =>
        createStreamPlaneHandler({
          sessions,
          logger,
          ...(writeDeadlineMs === undefined ? {} : { writeDeadlineMs }),
        })(req, res),
    })
    hub = createServer((clientReq, clientRes) =>
      proxyToUpstream({
        baseUrl: endpoints[0]?.baseUrl ?? '',
        secret: endpoints[0]?.secret ?? '',
        principalHeaders: {},
        upstreamPath: (clientReq.url ?? '/').replace(HUB_PLANE_BASE, ''),
        clientReq,
        clientRes,
        logger,
      }),
    )
    await new Promise<void>((done) => hub.listen(0, '127.0.0.1', done))
    const address = hub.address()
    port = typeof address === 'object' && address !== null ? address.port : 0
  })
  afterEach(async () => {
    await sessions.shutdown()
    hub.closeAllConnections()
    await new Promise<void>((done) => hub.close(() => done()))
    await dispose()
    expect(children).toBe(0)
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })

  const start = (
    who: { userId?: string; clientId?: string; film?: Film; copySound?: boolean } = {},
  ) =>
    sessions.start({
      ...{ itemId: 'm', userId: who.userId ?? 'ann', clientId: who.clientId ?? 'phone' },
      plan: planOf(who.film ?? film, who.copySound === true ? { convertSound: false } : {}),
    })
  const opened = async (who: Parameters<typeof start>[0] = {}) => {
    const result = await start(who)
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    return { ...result, base: result.url.replace(/index\.m3u8$/, '') }
  }
  const fetchIt = (path: string, method = 'GET'): Promise<Response> =>
    fetch(`http://127.0.0.1:${String(port)}${path}`, { method })
  const ends = (): readonly unknown[] =>
    logger.lines.filter((line) => line.message === 'conversion ended').map((l) => l.meta['reason'])

  const withSubtitles = async () => {
    const path = join(films, 'secret-folder.it.srt')
    writeFileSync(path, '1\n00:01:05,000 --> 00:01:07,000\nciao\n')
    source = async () => ({
      ...visible(film),
      subtitleFiles: [{ id: 'f1', path, format: 'srt', language: 'it', forced: false }],
    })
    const result = await sessions.start({
      ...{ itemId: 'm', userId: 'ann', clientId: 'phone' },
      plan: planOf(film, {
        subtitles: [
          {
            ...{ name: 'Italian (file)', language: 'it', forced: false },
            source: { kind: 'file', id: 'f1' },
          },
        ],
      }),
    })
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    return { ...result, base: result.url.replace(/index\.m3u8$/, ''), path }
  }

  it('a list of files that failed is asked again, never kept as no files', async () => {
    const stream = await withSubtitles()
    const good = await source()
    if (good.state !== 'visible') throw new Error('not visible')
    let failures = 1
    source = async () => {
      if (failures-- <= 0) return good
      const { subtitleFiles: _unlisted, ...rest } = good
      return { ...rest, subtitleFilesUnknown: true }
    }
    clock += ANSWER_MAX_AGE_MS + 1
    const before = asked
    const piece = await fetchIt(`${stream.base}sub0-1.vtt`)
    expect(await piece.text()).toContain('ciao')
    expect(asked).toBeGreaterThan(before + 1)
  })

  it('a film with subtitles is a master, its picture, and a rendition read piece by piece', async () => {
    const stream = await withSubtitles()
    const master = await (await fetchIt(stream.url)).text()
    expect(master).toContain('TYPE=SUBTITLES')
    expect(master).toContain('URI="sub0.m3u8"')
    expect(master).toContain('video.m3u8')
    expect(await (await fetchIt(`${stream.base}video.m3u8`)).text()).toContain('s0.m4s')
    const playlist = await (await fetchIt(`${stream.base}sub0.m3u8`)).text()
    expect(playlist).toContain('sub0-3.vtt')
    const piece = await fetchIt(`${stream.base}sub0-1.vtt`)
    expect(piece.headers.get('content-type')).toBe('text/vtt; charset=utf-8')
    expect(piece.headers.get('cache-control')).toBe('private, no-store')
    expect(await piece.text()).toContain('00:01:05.000 --> 00:01:07.000\nciao')
    for (const name of ['sub1.m3u8', 'sub1-0.vtt', 'sub0-4.vtt'])
      expect((await fetchIt(`${stream.base}${name}`)).status).toBe(404)
    for (const text of [master, playlist]) expect(text).not.toContain('secret-folder')
    expect(JSON.stringify(logger.lines)).not.toContain('secret-folder')

    await sessions.close({ streamId: stream.streamId, userId: 'ann' })
    expect((await fetchIt(`${stream.base}sub0-1.vtt`)).status).toBe(404)
  })

  it('a title hidden takes its subtitles with it', async () => {
    const stream = await withSubtitles()
    expect((await fetchIt(`${stream.base}sub0-0.vtt`)).status).toBe(200)
    source = async () => ({ state: 'hidden' })
    clock += ANSWER_MAX_AGE_MS + 1
    expect((await fetchIt(`${stream.base}sub0-1.vtt`)).status).toBe(404)
  })

  it('without subtitles the playlist is the film itself', async () => {
    const stream = await opened()
    expect(await (await fetchIt(stream.url)).text()).toContain('#EXTINF')
    expect((await fetchIt(`${stream.base}video.m3u8`)).status).toBe(404)
    expect((await fetchIt(`${stream.base}sub0.m3u8`)).status).toBe(404)
  })

  it('a player reads the playlist, the header and a segment, and none of it may be kept', async () => {
    const stream = await opened()
    const playlist = await fetchIt(stream.url)
    expect(playlist.status).toBe(200)
    expect(playlist.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    const lengths = [...(await playlist.text()).matchAll(/#EXTINF:([\d.]+)/g)]
    expect(lengths.reduce((sum, match) => sum + Number(match[1]), 0)).toBeCloseTo(200, 3)

    const init = await fetchIt(`${stream.base}init.mp4`)
    const segment = await fetchIt(`${stream.base}s2.m4s`)
    for (const answer of [playlist, init, segment]) {
      expect(answer.headers.get('cache-control')).toBe('private, no-store')
      expect(answer.headers.get('referrer-policy')).toBe('no-referrer')
    }
    const times = shownTimes(
      Buffer.concat([
        Buffer.from(await init.arrayBuffer()),
        Buffer.from(await segment.arrayBuffer()),
      ]),
    )
    expect(times[0]).toBeCloseTo(film.starts[2] ?? -1, 3)
    const head = await fetchIt(`${stream.base}s2.m4s`, 'HEAD')
    expect(head.headers.get('content-length')).toBe(segment.headers.get('content-length'))
  })

  it('no log line holds the token or the path of the film', async () => {
    const stream = await opened()
    await fetchIt(stream.url)
    await (await fetchIt(`${stream.base}s1.m4s`)).arrayBuffer()
    await fetchIt(`${stream.base}nothing`)
    await fetchIt(stream.url, 'POST')
    await sessions.close({ streamId: stream.streamId, userId: 'ann' })
    await fetchIt(stream.url)
    const token = stream.url.split('/')[4] ?? ''
    expect(token.length).toBe(32)
    expect(logger.lines.length).toBeGreaterThan(4)
    const text = JSON.stringify(logger.lines)
    expect(text).not.toContain(token)
    expect(text).not.toContain(film.path)
  })

  it('a random token, an ended stream and a name it never wrote are all 404', async () => {
    const stream = await opened()
    const random = 'A'.repeat(32)
    for (const path of [
      `${HUB_PLANE_BASE}/stream/${random}/index.m3u8`,
      `${HUB_PLANE_BASE}/stream/${stream.streamId}/index.m3u8`,
      `${stream.base}s999.m4s`,
      `${stream.base}s0.m4s.part`,
      `${stream.base}x/index.m3u8`,
    ])
      expect((await fetchIt(path)).status).toBe(404)
    await sessions.close({ streamId: stream.streamId, userId: 'ann' })
    expect((await fetchIt(stream.url)).status).toBe(404)
  })

  it('a title hidden while it plays stops within ten seconds', async () => {
    const stream = await opened()
    expect((await fetchIt(`${stream.base}s0.m4s`)).status).toBe(200)
    const before = asked
    expect((await fetchIt(`${stream.base}s1.m4s`)).status).toBe(200)
    expect(asked).toBe(before)
    source = async () => ({ state: 'hidden' })
    clock += ANSWER_MAX_AGE_MS + 1
    expect((await fetchIt(`${stream.base}s2.m4s`)).status).toBe(404)
    await until(() => ends().length === 1, 'the stream ended')
    expect(ends()).toEqual(['title-hidden'])
    expect(await sessions.renew({ streamId: stream.streamId, userId: 'ann' })).toEqual({
      ...{ state: 'ended', endReason: 'title-hidden', waitingFor: null },
    })
  })

  it('a library that does not answer is 503, and the stream lives on', async () => {
    const stream = await opened()
    expect((await fetchIt(stream.url)).status).toBe(200)
    source = async () => {
      throw new Error('library away')
    }
    clock += ANSWER_MAX_AGE_MS + 1
    const refused = await fetchIt(stream.url)
    expect(refused.status).toBe(503)
    expect(refused.headers.get('retry-after')).toBe('2')
    source = async () => visible(film)
    expect((await fetchIt(stream.url)).status).toBe(200)
    expect(ends()).toEqual([])
  })

  it('a file that changed or went ends the stream', async () => {
    const stream = await opened()
    await opened({ clientId: 'tablet' })
    source = async () => ({ ...visible(film), size: 1 })
    clock += ANSWER_MAX_AGE_MS + 1
    expect((await fetchIt(stream.url)).status).toBe(404)
    await until(() => ends().length === 1, 'the stream ended')
    expect(ends()).toEqual(['file-changed'])
  })

  it.each<[string, () => void, string]>([
    ['switched off', () => (enabled = false), 'conversion-off'],
    ['hidden', () => (source = async () => ({ state: 'hidden' })), 'not-found'],
    ['gone', () => (source = async () => ({ state: 'gone' })), 'not-found'],
    ['changed', () => (source = async () => ({ ...visible(film), mtimeMs: 1 })), 'file-changed'],
    ['unreadable', () => (source = () => Promise.reject(new Error('x'))), 'access-unreadable'],
    [
      'disk nearly full',
      () => (space = { freeBytes: 99 * GB, totalBytes: 1000 * GB }),
      'disk-full',
    ],
    ['disk not readable', () => (space = null), 'disk-unknown'],
  ])('%s: the start is refused by name, and nothing starts', async (_what, change, reason) => {
    change()
    expect(await start()).toEqual({ ok: false, reason, slots: null })
    expect(children).toBe(0)
    expect(logger.lines.some((line) => line.meta['reason'] === reason)).toBe(true)
  })

  it('a device has one stream: the new one replaces the old, and only on that device', async () => {
    const first = await opened()
    const other = await opened({ clientId: 'tablet' })
    // The same film the same way is the same stream; made another way it is a new one.
    expect((await opened()).url).toBe(first.url)
    const second = await opened({ copySound: true })
    expect((await fetchIt(first.url)).status).toBe(404)
    expect((await fetchIt(other.url)).status).toBe(200)
    expect((await fetchIt(second.url)).status).toBe(200)
    await until(() => ends().length === 1, 'the first ended')
    expect(ends()).toEqual(['replaced'])
  })

  it('every slot taken is busy; the same device may still replace its own', async () => {
    for (let i = 0; i < SLOTS; i += 1) await opened({ userId: `u${String(i)}` })
    expect(await start({ userId: 'one-more' })).toEqual({
      ...{ ok: false, reason: 'converter-busy' },
      slots: { of: 'everybody', used: SLOTS, limit: SLOTS },
    })
    expect((await start({ userId: 'u0' })).ok).toBe(true)
  })

  it('nobody but its owner renews or closes a stream', async () => {
    const stream = await opened()
    const bob = { streamId: stream.streamId, userId: 'bob' }
    expect(await sessions.renew(bob)).toEqual({
      ...{ state: 'ended', endReason: null, waitingFor: null },
    })
    expect(await sessions.close(bob)).toEqual({
      ...{ state: 'ended', endReason: null, waitingFor: null },
    })
    expect((await fetchIt(stream.url)).status).toBe(200)
  })

  it('sleeps in silence, frees its slot, wakes for a segment, and ends when nobody comes back', async () => {
    const stream = await opened()
    await (await fetchIt(`${stream.base}s0.m4s`)).arrayBuffer()
    clock += SLOT_SILENCE_MS - 1
    await sessions.tick()
    expect(children).toBe(1)
    clock += 1
    await sessions.tick()
    expect(children).toBe(0)
    expect(ends()).toEqual([])
    for (let i = 0; i < SLOTS; i += 1) await opened({ userId: `u${String(i)}` })
    // Its address still works; its slot is another's now.
    expect((await fetchIt(stream.url)).status).toBe(200)
    expect((await fetchIt(`${stream.base}s9.m4s`)).status).toBe(503)
    const one = await opened({ userId: 'u0' })
    await sessions.close({ streamId: one.streamId, userId: 'u0' })
    expect((await fetchIt(`${stream.base}s9.m4s`)).status).toBe(200)

    clock += SLOT_SILENCE_MS
    await sessions.tick()
    clock += SLEEP_MS
    await sessions.tick()
    await until(() => ends().includes('lease-expired'), 'the lease expired')
    expect((await fetchIt(stream.url)).status).toBe(404)
  })

  it('asleep while detection is slow: 503 with the reason, and it wakes once that is over', async () => {
    const stream = await opened()
    clock += SLOT_SILENCE_MS
    await sessions.tick()
    detectionBusy = true
    const mine = { streamId: stream.streamId, userId: 'ann' }
    expect((await fetchIt(`${stream.base}s0.m4s`)).status).toBe(503)
    expect(logger.lines.at(-1)?.meta['reason']).toBe('detection-busy')
    expect(await sessions.renew(mine)).toEqual({
      ...{ state: 'sleeping', endReason: null, waitingFor: 'detection-busy' },
    })
    expect(children).toBe(0)
    detectionBusy = false
    expect((await fetchIt(`${stream.base}s0.m4s`)).status).toBe(200)
  })

  it('a stream nobody closes ends at its greatest age, renewed or not', async () => {
    const stream = await opened()
    clock += MAX_AGE_MS
    await sessions.renew({ streamId: stream.streamId, userId: 'ann' })
    await sessions.tick()
    expect(await sessions.renew({ streamId: stream.streamId, userId: 'ann' })).toEqual({
      ...{ state: 'ended', endReason: 'max-age', waitingFor: null },
    })
  })

  it('a shutdown leaves no child and no folder, one reason each, and starts nothing more', async () => {
    const stream = await opened()
    await opened({ clientId: 'tablet' })
    await (await fetchIt(`${stream.base}s0.m4s`)).arrayBuffer()
    const held = fetchIt(`${stream.base}s40.m4s`)
    await until(() => children > 0, 'a child runs')
    expect(readdirSync(dir).length).toBeGreaterThan(0)
    await sessions.shutdown()
    expect(children).toBe(0)
    expect(readdirSync(dir)).toEqual([])
    expect(ends()).toEqual(['shutdown', 'shutdown'])
    expect((await held).status).toBe(404)
    expect(await start()).toMatchObject({ ok: false })
  })

  it('a file that is no film ends as converter-failed, with what the converter said', async () => {
    mkdirSync(dir, { recursive: true })
    const path = join(films, 'junk.mkv')
    writeFileSync(path, 'junk')
    const junk: Film = { ...film, path }
    source = async () => visible(junk)
    const stream = await opened({ film: junk })
    await until(() => ends().length === 1, 'it ended')
    expect((await fetchIt(stream.url)).status).toBe(404)
    const [line] = logger.lines.filter((entry) => entry.message === 'conversion ended')
    expect(line).toMatchObject({
      level: 'warn',
      tags: { itemId: 'm', sessionId: stream.streamId },
      meta: { reason: 'converter-failed', stderr: expect.stringContaining('Invalid data') },
    })
  })

  it('a player that takes no bytes is cut', async () => {
    source = async () => visible(heavy)
    const stream = await opened({ film: heavy })
    const whole = await (await fetchIt(`${stream.base}s1.m4s`)).arrayBuffer()
    expect(whole.byteLength).toBeGreaterThan(8 * 1024 * 1024)
    // From here on: the reading above must finish however busy the machine is.
    writeDeadlineMs = 300
    const stalled = httpGet({ host: '127.0.0.1', port, path: `${stream.base}s1.m4s` }, (res) =>
      res.pause(),
    )
    stalled.on('error', () => undefined)
    await until(
      () => logger.lines.some((line) => line.message.startsWith('stream request cut')),
      'the player was cut',
    )
    stalled.destroy()
  })
})
