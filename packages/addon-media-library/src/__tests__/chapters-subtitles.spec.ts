import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { parseFfmpegReport } from '../probe.js'
import { FILES } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { toWebVtt } from '../subtitle-convert.js'
import { createSubtitlePlaneHandler, SUBTITLE_MAX_BYTES } from '../subtitle-plane.js'
import { discoverSubtitles } from '../subtitle-sidecars.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const REPORT = `Input #0, matroska,webm, from '/mnt/tv/a.mkv':
  Metadata:
    title           : The Movie
  Duration: 00:42:10.50, start: 0.000000, bitrate: 5000 kb/s
  Chapters:
    Chapter #0:0: start 0.000000, end 90.500000
      Metadata:
        title           : Intro
    Chapter #0:1: start 90.500000, end 1200.000000
    Chapter #0:2: start 1200.000000, end 2530.500000
      Metadata:
        title           : Credits
  Stream #0:0(eng): Video: h264 (High), yuv420p, 1920x1080, 23.98 fps (default)
    Metadata:
      title           : Main video
At least one output file must be specified`

describe('chapters in the ffmpeg report', () => {
  it('reads start, end and title; a chapter with no title is null; a stream title is not a chapter title', () => {
    expect(parseFfmpegReport(REPORT).chapters).toEqual([
      { startSec: 0, endSec: 90.5, title: 'Intro' },
      { startSec: 90.5, endSec: 1200, title: null },
      { startSec: 1200, endSec: 2530.5, title: 'Credits' },
    ])
  })

  it('a report without chapters has none', () => {
    expect(parseFfmpegReport('  Stream #0:0: Video: h264, yuv420p, 1280x720').chapters).toEqual([])
  })
})

describe('chapters through the scanner and getItem', () => {
  let real: RealDb
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
  })
  afterEach(() => real.close())

  it('stores the probed chapters and returns them on getItem', async () => {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const detail = await store.getItem('ann', 'arr-movies:m:7')
    expect(detail?.chapters).toEqual([
      { startSec: 0, endSec: 90, title: 'Intro' },
      { startSec: 90, endSec: 3600, title: null },
    ])
  })

  it('a chapters-only re-probe that fails keeps the good row and says so; the count is logged once', async () => {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const rows = await store.queryFiles({})
    await real.db.upsertMany(
      FILES,
      ['path'],
      rows.map((row) => ({ ...row, chapters: null })),
    )
    logger.lines.length = 0
    await scanLibrary(
      {
        ...rig.deps,
        probe: async () => {
          throw new Error('ffmpeg unavailable')
        },
      },
      ARR_SOURCES,
    )
    const after = await store.queryFiles({})
    expect(after.map((row) => row.probeOk)).toEqual(rows.map(() => true))
    expect(after.map((row) => row.container)).toEqual(rows.map((row) => row.container))
    expect(after.every((row) => row.chapters == null)).toBe(true)
    const failed = logger.lines.filter((l) => l.message.startsWith('chapters probe failed'))
    expect(failed.length).toBe(rows.length)
    expect(failed[0]?.tags).toHaveProperty('itemId')
    const counted = logger.lines.filter((l) => l.message.includes('only to read their chapters'))
    expect(counted.length).toBe(1)
  })

  it('a file probed before chapters existed is probed again on the next scan, once', async () => {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    // Age the rows: chapters absent, as a scan of the previous version left them.
    const rows = await store.queryFiles({})
    await real.db.upsertMany(
      FILES,
      ['path'],
      rows.map((row) => ({ ...row, chapters: null })),
    )
    rig.probed.length = 0
    await scanLibrary(rig.deps, ARR_SOURCES)
    expect(rig.probed.length).toBe(rows.length)
    rig.probed.length = 0
    await scanLibrary(rig.deps, ARR_SOURCES)
    expect(rig.probed).toEqual([])
  })
})

describe('sidecar discovery', () => {
  const listing = (...names: string[]): Map<string, string> =>
    new Map(names.map((name) => [name.toLowerCase(), name]))

  it('reads language and forced from the file name; a bare name has neither', () => {
    const found = discoverSubtitles(
      '/lib/Movie (2020)/Movie (2020).mkv',
      listing(
        'Movie (2020).mkv',
        'Movie (2020).srt',
        'Movie (2020).en.srt',
        'Movie (2020).it.forced.ass',
        'movie (2020).pt-BR.vtt',
        'Movie (2020).fr.SSA',
      ),
    )
    const byName = Object.fromEntries(
      found.map((sidecar) => [sidecar.filePath.split('/').pop(), sidecar]),
    )
    expect(byName['Movie (2020).srt']).toMatchObject({
      language: null,
      forced: false,
      format: 'srt',
    })
    expect(byName['Movie (2020).en.srt']).toMatchObject({
      language: 'en',
      forced: false,
    })
    expect(byName['Movie (2020).it.forced.ass']).toMatchObject({
      language: 'it',
      forced: true,
      format: 'ass',
    })
    expect(byName['movie (2020).pt-BR.vtt']).toMatchObject({
      language: 'pt-br',
      format: 'vtt',
    })
    expect(byName['Movie (2020).fr.SSA']).toMatchObject({
      language: 'fr',
      format: 'ssa',
    })
    expect(new Set(found.map((sidecar) => sidecar.id)).size).toBe(5)
  })

  it('finds nothing for a neighbour with another name or another extension', () => {
    expect(
      discoverSubtitles(
        '/lib/Movie.mkv',
        listing('Movie.mkv', 'Movie2.srt', 'Other.en.srt', 'Movie.nfo', 'Movie.en.txt'),
      ),
    ).toEqual([])
  })
})

describe('subtitle conversion', () => {
  const SRT =
    '﻿1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,250\r\nTwo\r\nlines\r\n'
  const ASS = `[Script Info]
Title: x

[V4+ Styles]
Format: Name, Fontname
Style: Default,Arial

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\an8}{\\i1}Hello, world{\\i0}\\Nsecond
Dialogue: 0,0:01:00.00,0:01:02.25,Default,,0,0,0,,Two
Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10
`

  it('SRT becomes WebVTT: header, dot decimals, text kept', () => {
    expect(toWebVtt(SRT, 'srt')).toBe(
      'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\n<i>Hello</i>\n\n00:01:00.000 --> 00:01:02.250\nTwo\nlines\n',
    )
  })

  it('ASS becomes WebVTT: dialogue text kept (commas too), styling and drawings dropped', () => {
    expect(toWebVtt(ASS, 'ass')).toBe(
      'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello, world\nsecond\n\n00:01:00.000 --> 00:01:02.250\nTwo\n',
    )
  })

  it('offsetMs shifts every cue, and a cue is clamped at 0 or dropped when nothing is left', () => {
    expect(toWebVtt(SRT, 'srt', 2000)).toContain('00:00:03.500 --> 00:00:05.000')
    expect(toWebVtt(SRT, 'srt', -2000)).toContain('00:00:00.000 --> 00:00:01.000')
    const dropped = toWebVtt(SRT, 'srt', -3000)
    expect(dropped).not.toContain('Hello')
    expect(dropped).toContain('00:00:57.000 --> 00:00:59.250')
  })
})

describe('the subtitle plane', () => {
  let dir: string
  let server: Server
  let base: string
  const logger = recordingLogger()
  const ITEM = 'arr-movies:m:7'

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-subs-'))
    const root = join(dir, 'library')
    mkdirSync(root)
    writeFileSync(join(root, 'movie.mkv'), 'x')
    writeFileSync(join(root, 'movie.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
    writeFileSync(join(dir, 'secret.srt'), '1\n00:00:01,000 --> 00:00:02,000\nSecret\n')
    symlinkSync(join(dir, 'secret.srt'), join(root, 'movie.it.srt'))
    writeFileSync(join(root, 'movie.zz.srt'), Buffer.alloc(SUBTITLE_MAX_BYTES + 1, 'a'))
    const handler = createSubtitlePlaneHandler({
      sidecars: async (id) =>
        id === ITEM
          ? discoverSubtitles(
              join(root, 'movie.mkv'),
              new Map(
                ['movie.mkv', 'movie.en.srt', 'movie.it.srt', 'movie.zz.srt'].map((n) => [n, n]),
              ),
            )
          : null,
      roots: async () => [root],
      logger,
    })
    server = createServer((req, res) => void handler(req, res, 'ann'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  })
  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    rmSync(dir, { recursive: true, force: true })
  })

  const idOf = (name: string): string =>
    discoverSubtitles('/x/movie.mkv', new Map([[name, name]]))[0]?.id ?? ''

  it('serves a sidecar as WebVTT, shifted by offsetMs', async () => {
    const plain = await fetch(`${base}/${ITEM}/${idOf('movie.en.srt')}`)
    expect(plain.status).toBe(200)
    expect(plain.headers.get('content-type')).toContain('text/vtt')
    expect(await plain.text()).toContain('00:00:01.000 --> 00:00:02.000')
    const shifted = await fetch(`${base}/${ITEM}/${idOf('movie.en.srt')}?offsetMs=-1500`)
    expect(await shifted.text()).toContain('00:00:00.000 --> 00:00:00.500')
  })

  it('refuses an id that is not a sidecar of the item, a path, and an unknown item', async () => {
    expect((await fetch(`${base}/${ITEM}/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404)
    expect((await fetch(`${base}/${ITEM}/movie.en.srt`)).status).toBe(404)
    expect((await fetch(`${base}/arr-movies:m:99/${idOf('movie.en.srt')}`)).status).toBe(404)
  })

  const lastWarning = (): string | undefined =>
    logger.lines.filter((line) => line.level !== 'debug').at(-1)?.message

  it('refuses an id that is not a sidecar of the item, for that reason', async () => {
    expect((await fetch(`${base}/${ITEM}/ffffffffff`)).status).toBe(404)
    expect(lastWarning()).toBe('subtitle request refused: not a sidecar of this item')
  })

  it('refuses a sidecar whose real path leaves the library, for that reason', async () => {
    expect((await fetch(`${base}/${ITEM}/${idOf('movie.it.srt')}`)).status).toBe(404)
    expect(lastWarning()).toBe('subtitle request refused: outside the library roots')
  })

  it('refuses a sidecar over SUBTITLE_MAX_BYTES, for that reason', async () => {
    expect((await fetch(`${base}/${ITEM}/${idOf('movie.zz.srt')}`)).status).toBe(404)
    expect(lastWarning()).toBe('subtitle request refused: file too large')
  })

  it('refuses an offset that is not a bounded signed integer', async () => {
    const id = idOf('movie.en.srt')
    for (const bad of ['abc', '1.5', '600001', '-600001'])
      expect((await fetch(`${base}/${ITEM}/${id}?offsetMs=${bad}`)).status).toBe(400)
    expect((await fetch(`${base}/${ITEM}/${id}?offsetMs=600000`)).status).toBe(200)
  })
})

describe('getItem lists the sidecars', () => {
  let real: RealDb
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
  })
  afterEach(() => real.close())

  it('exposes id, language, forced, format, label and the serve path', async () => {
    const store = new LibraryStore(
      real.db,
      logger,
      undefined,
      undefined,
      async () =>
        new Map([
          ['gamma.mkv', 'gamma.mkv'],
          ['gamma.it.forced.srt', 'gamma.it.forced.srt'],
        ]),
    )
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const detail = await store.getItem('ann', 'arr-movies:m:7')
    expect(detail?.externalSubtitles).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{10}$/),
        language: 'it',
        forced: true,
        format: 'srt',
        label: 'it forced',
        path: expect.stringMatching(
          /^\/addon\/media-library\/subtitle\/arr-movies:m:7\/[0-9a-f]{10}$/,
        ),
      },
    ])
  })
})
