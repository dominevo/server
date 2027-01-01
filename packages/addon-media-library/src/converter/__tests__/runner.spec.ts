import { type SpawnOptions, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ConverterFailed, type FilmPiece, filmArgs, readFilm } from '../runner.js'
import { FFMPEG, type Film, makeFilm, planOf, REAL_FFMPEG } from './fixtures.js'

const spawnSleep = (options?: SpawnOptions) => spawn('sleep', ['30'], options ?? {})
const never = new AbortController().signal

describe('the converter child, with the real ffmpeg', REAL_FFMPEG, () => {
  let dir: string
  let film: Film
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'convert-runner-'))
    film = makeFilm(dir, 'h264', { seconds: 20 })
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const pieces = async (seekSec: number | null, path = film.path): Promise<FilmPiece[]> => {
    const all: FilmPiece[] = []
    for await (const piece of readFilm(
      { ffmpegPath: FFMPEG },
      { path, plan: planOf(film), seekSec },
      never,
    ))
      all.push(piece)
    return all
  }

  it('gives one header, then fragments that say when they are shown', async () => {
    const [header, first, ...rest] = await pieces(null)
    expect(header?.kind).toBe('init')
    expect(first).toMatchObject({ kind: 'fragment', time: { startSec: 0, key: true } })
    expect(rest.every((piece) => piece.kind === 'fragment')).toBe(true)
  })

  it('a child that fails says how, and is an error', async () => {
    const failure = await pieces(null, join(dir, 'missing.mkv')).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ConverterFailed)
    expect(failure).toMatchObject({ stderrTail: expect.stringContaining('No such file') })
  })

  it('a file that names something else to open gets files only', async () => {
    const path = join(dir, 'list.m3u8')
    writeFileSync(
      path,
      '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ndata:video/mp2t,xx.ts\n#EXT-X-ENDLIST\n',
    )
    expect(await pieces(null, path).catch((error: unknown) => error)).toMatchObject({
      stderrTail: expect.stringContaining("not on whitelist 'file'"),
    })
  })

  it('a child that says nothing is killed', async () => {
    const read = readFilm(
      {
        ffmpegPath: FFMPEG,
        silentMs: 100,
        spawnFn: (_command, _args, options) => spawnSleep(options),
      },
      { path: film.path, plan: planOf(film), seekSec: null },
      never,
    )
    await expect(read.next()).rejects.toThrow('stopped answering')
  })

  it('never names a video encoder, whatever the plan', () => {
    for (const videoCodec of ['h264', 'hevc'] as const)
      for (const convertSound of [true, false])
        for (const audioStream of [null, 1]) {
          const args = filmArgs({
            ...{ path: '/films/a.mkv', seekSec: 3 },
            plan: { videoStream: 0, videoCodec, audioStream, convertSound },
          })
          expect(args[args.indexOf('-c:v') + 1]).toBe('copy')
          expect(args.filter((arg) => /^(lib)?x26|vaapi|nvenc|qsv|videotoolbox/.test(arg))).toEqual(
            [],
          )
          expect(args.includes('-tag:v')).toBe(videoCodec === 'hevc')
        }
  })
})
