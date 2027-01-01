/** A smaller picture made by the real ffmpeg: the same cuts from any start, one header, SDR. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaTranscodePlan } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Conversion } from '../conversion.js'
import { RENDITION_THREADS } from '@dominevo/types'
import { type FilmPiece, filmArgs, KEYFRAMES_NAMED, readFilm } from '../runner.js'
import { SegmentStore } from '../segment-store.js'
import {
  FFMPEG,
  type Film,
  ffmpeg,
  pictureTimes,
  planOf,
  REAL_FFMPEG,
  recordingLogger,
  shownTimes,
} from './fixtures.js'

const never = new AbortController().signal
const SECONDS = 24

/** A ten-bit HEVC film marked as HDR10, larger than the 360p box, a keyframe every two seconds. */
function makeHdrFilm(dir: string): Film {
  const path = join(dir, 'hdr.mkv')
  ffmpeg([
    ...['-f', 'lavfi', '-i', `testsrc2=size=854x480:rate=24000/1001:duration=${String(SECONDS)}`],
    ...['-f', 'lavfi', '-i', `sine=duration=${String(SECONDS)}`],
    ...['-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-x265-params'],
    'bframes=4:b-adapt=0:open-gop=1:keyint=48:min-keyint=24:log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc',
    ...['-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc'],
    ...['-c:a', 'ac3', '-ac', '6', '-shortest', path],
  ])
  const starts = [0]
  for (const key of pictureTimes(path, true)) if (key - (starts.at(-1) ?? 0) >= 6) starts.push(key)
  return { path, codec: 'hevc', starts, durationSec: SECONDS }
}

describe('the words of a smaller picture', () => {
  const plan = {
    ...{ videoStream: 0, videoCodec: 'h264' as const, audioStream: 1, convertSound: false },
    ...{ rendition: '480p' as const, segmentStartsSec: [0, 6.006, 12.012, 18.018] },
  }
  const valueOf = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1]

  it('one encoder, the box of the rendition, its ceiling, stereo AAC', () => {
    const args = filmArgs({ path: '/films/a.mkv', plan, seekSec: null })
    expect(valueOf(args, '-c:v')).toBe('libx264')
    expect(valueOf(args, '-profile:v')).toBe('high')
    expect(valueOf(args, '-pix_fmt')).toBe('yuv420p')
    expect(valueOf(args, '-maxrate')).toBe('1872k')
    expect(valueOf(args, '-vf')).toMatch(/scale='min\(854,iw\)':'min\(480,ih\)':.*format=yuv420p$/)
    expect(valueOf(args, '-vf')).not.toContain('tonemap')
    expect(valueOf(args, '-c:a')).toBe('aac')
    expect(valueOf(args, '-b:a')).toBe('128k')
    expect(valueOf(args, '-ac')).toBe('2')
  })

  it('the decoder, the filters and the encoder each have their own few threads', () => {
    const args = filmArgs({ path: '/films/a.mkv', plan, seekSec: null })
    const input = args.indexOf('-i')
    const named = args.flatMap((word, at) => (word === '-threads' ? [at] : []))
    const { decode, filter, encode } = RENDITION_THREADS.watched
    // Before the file it is the decoder's, after it the encoder's.
    expect(named.map((at) => [at < input, args[at + 1]])).toEqual([
      [true, String(decode)],
      [false, String(encode)],
    ])
    expect(valueOf(args, '-filter_threads')).toBe(String(filter))
    // A copied picture decodes and filters nothing.
    const { rendition: _, ...copied } = plan
    const copy = filmArgs({ path: '/films/a.mkv', plan: copied, seekSec: null })
    expect(copy.filter((word) => word === '-threads')).toHaveLength(1)
    expect(copy).not.toContain('-filter_threads')
  })

  it('only pictures the film marks as interlaced are deinterlaced, before anything else', () => {
    const args = filmArgs({ path: '/films/a.mkv', plan, seekSec: null })
    expect(valueOf(args, '-vf')).toMatch(
      /^bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=/,
    )
  })

  it('a keyframe where each LATER segment starts: a time already passed costs one more each', () => {
    const at = (seekSec: number | null) =>
      valueOf(filmArgs({ path: '/films/a.mkv', plan, seekSec }), '-force_key_frames')
    expect(at(null)).toBe('6.005,12.011,18.017')
    expect(at(12.011)).toBe('18.017')
    expect(filmArgs({ path: '/a.mkv', plan, seekSec: 18.017 })).not.toContain('-force_key_frames')
  })

  it('an HDR source is mapped to SDR, and only that one', () => {
    const chain = (videoRange: MediaTranscodePlan['videoRange']) =>
      valueOf(filmArgs({ path: '/a.mkv', plan: { ...plan, videoRange }, seekSec: null }), '-vf')
    expect(chain('PQ')).toContain('tonemap=')
    expect(chain('HLG')).toContain('tonemap=')
    expect(chain('SDR')).not.toContain('tonemap')
  })

  it('names no more starts than a command line takes', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => i * 6)
    const args = filmArgs({
      path: '/a.mkv',
      plan: { ...plan, segmentStartsSec: many },
      seekSec: null,
    })
    expect(valueOf(args, '-force_key_frames')?.split(',')).toHaveLength(KEYFRAMES_NAMED)
    expect(valueOf(args, '-force_key_frames')?.length).toBeLessThan(120_000)
  })
})

describe('an interlaced film, with the real ffmpeg', REAL_FFMPEG, () => {
  /** Fifty moving pictures a second: woven two by two they are twenty-five interlaced ones. */
  const MOVING = 'testsrc2=size=854x480:rate=50:duration=6,scroll=horizontal=0.01'
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'convert-interlaced-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('each picture made is one moment of the film, not two woven together', async () => {
    const path = join(dir, 'interlaced.mkv')
    ffmpeg([
      ...['-f', 'lavfi', '-i', `${MOVING},interlace`],
      // The encoder marks every picture as interlaced: that mark is what the filter reads.
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-flags', '+ilme+ildct', '-top', '1'],
      ...['-g', '50', path],
    ])
    const plan = {
      ...{ videoStream: 0, videoCodec: 'h264' as const, audioStream: null, convertSound: false },
      ...{ rendition: '360p' as const, segmentStartsSec: [0] },
    }
    const made: Uint8Array[] = []
    for await (const piece of readFilm(
      { ffmpegPath: FFMPEG },
      { path, plan, seekSec: null },
      never,
    ))
      made.push(piece.bytes)
    const out = join(dir, 'made.mp4')
    writeFileSync(out, Buffer.concat(made))
    // What a deinterlaced picture is: every other picture of the moving film, in the same box.
    const moment = `${MOVING},select='not(mod(n\\,2))',setpts=N/25/TB,scale=640:360,format=yuv420p`
    const said = spawnSync(
      FFMPEG,
      [
        ...['-hide_banner', '-i', out, '-f', 'lavfi', '-i', moment],
        ...['-lavfi', '[0:v]setpts=N/25/TB[made];[made][1:v]psnr', '-f', 'null', '-'],
      ],
      { encoding: 'utf8' },
    ).stderr
    const likeness = Number(/average:([\d.]+)/.exec(said)?.[1])
    // Measured: woven pictures scaled as they are come to 24 dB of it, deinterlaced ones to 36.
    expect(likeness).toBeGreaterThan(30)
  })
})

describe('a smaller picture, with the real ffmpeg', REAL_FFMPEG, () => {
  let dir: string
  let film: Film
  let plan: MediaTranscodePlan
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'convert-rendition-'))
    film = makeHdrFilm(dir)
    plan = planOf(film, { rendition: '360p', videoRange: 'PQ', cause: 'quality' })
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const pieces = async (seekSec: number | null): Promise<FilmPiece[]> => {
    const all: FilmPiece[] = []
    for await (const piece of readFilm(
      { ffmpegPath: FFMPEG },
      { path: film.path, plan, seekSec },
      never,
    ))
      all.push(piece)
    return all
  }
  const keysOf = (all: readonly FilmPiece[]): number[] =>
    all.flatMap((piece) =>
      piece.kind === 'fragment' && piece.time?.key === true ? [piece.time.startSec] : [],
    )
  const fileOf = (all: readonly FilmPiece[]): Buffer =>
    Buffer.concat(all.map((piece) => piece.bytes))

  it('the film has the segments the test needs', () => {
    expect(film.starts.length).toBeGreaterThanOrEqual(4)
  })

  it('cuts at the film’s own segment starts, and shows every picture at its own time', async () => {
    const all = await pieces(null)
    for (const start of film.starts)
      expect(keysOf(all).some((key) => Math.abs(key - start) <= 0.005)).toBe(true)
    const shown = shownTimes(fileOf(all))
    const own = pictureTimes(film.path)
    expect(shown).toHaveLength(own.length)
    shown.forEach((time, i) => expect(time).toBeCloseTo(own[i] ?? -1, 2))
  })

  it('started in the middle: the same header, and the segment’s own first picture', async () => {
    const [header] = await pieces(null)
    const third = film.starts[2] ?? -1
    const middle = await pieces(third - 0.001)
    if (header === undefined || middle[0] === undefined) throw new Error('no header')
    expect(middle[0].kind).toBe('init')
    expect(Buffer.compare(middle[0].bytes, header.bytes)).toBe(0)
    expect(middle[1]).toMatchObject({ kind: 'fragment', time: { key: true } })
    const first = middle[1]?.kind === 'fragment' ? middle[1].time?.startSec : undefined
    expect(first).toBeCloseTo(third, 2)
    // No keyframe but at the later starts: one for each start already passed would be three here.
    const early = keysOf(middle).filter((key) => key < third + 1)
    expect(early).toHaveLength(1)
  })

  it('is H.264 in eight bits, SDR, inside the box, with stereo AAC', async () => {
    const path = join(dir, 'made.mp4')
    writeFileSync(path, fileOf(await pieces(null)))
    const said = spawnSync(FFMPEG, ['-hide_banner', '-i', path], { encoding: 'utf8' }).stderr
    expect(said).toMatch(/Video: h264 \(High\).*yuv420p\(.*bt709.*\), 640x360/)
    expect(said).not.toMatch(/smpte2084|bt2020/)
    expect(said).toMatch(/Audio: aac.*stereo/)
  })

  it('a conversion serves a segment asked in the middle, then one before it', async () => {
    const faults: string[] = []
    const store = new SegmentStore(join(dir, 'segments'))
    const conversion = new Conversion({
      ...{ path: film.path, plan: { ...plan, startSec: film.starts[2] ?? 0 }, store },
      read: (job, signal) => readFilm({ ffmpegPath: FFMPEG }, job, signal),
      ...{ logger: recordingLogger(), tags: {}, mayWrite: () => true, now: () => Date.now() },
      onFault: (reason, detail) => void faults.push(`${reason} ${JSON.stringify(detail)}`),
    })
    try {
      conversion.begin()
      expect(await conversion.segment(2, never)).toBe('ready')
      expect(await conversion.segment(0, never)).toBe('ready')
      expect(await conversion.segment(1, never)).toBe('ready')
      expect(faults).toEqual([])
    } finally {
      await conversion.close()
      await store.destroy()
    }
  })
})
