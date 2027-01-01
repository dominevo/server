/** The argv of an offline copy, run by the real ffmpeg. */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildOfflineCopyArgv } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FFMPEG, ffmpeg, makeFilm, REAL_FFMPEG } from './fixtures.js'

let dir: string

/** The checksum of every picture packet. */
const pictures = (path: string): string[] =>
  ffmpeg(['-i', path, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-'])
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(',').at(-1)?.trim() ?? '')

describe('an offline copy made by the real ffmpeg', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'offline-argv-'))
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('copies the picture bit for bit and encodes the sound to AAC', REAL_FFMPEG, () => {
    const film = makeFilm(dir, 'h264', { seconds: 6 })
    const outputPath = join(dir, 'video.mp4')
    execFileSync(
      FFMPEG,
      buildOfflineCopyArgv({
        path: film.path,
        video: {
          stream: 0,
          codec: 'h264',
          audio: [{ stream: 1, convert: true, language: 'eng' }],
          outputPath,
        },
        subtitles: [],
      }),
    )
    expect(pictures(outputPath)).toEqual(pictures(film.path))
    const said = spawnSync(FFMPEG, ['-hide_banner', '-i', outputPath], { encoding: 'utf8' }).stderr
    expect(said).toMatch(/\(eng\).*Audio: aac/)
    expect(said).not.toContain('Audio: ac3')
  })
})

describe('a smaller offline copy made by the real ffmpeg', () => {
  let folder: string
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'offline-rendition-'))
  })
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true })
  })

  it('is one MP4 inside the box, H.264 in eight bits, every sound stereo AAC', REAL_FFMPEG, () => {
    const path = join(folder, 'film.mkv')
    ffmpeg([
      ...['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=4'],
      ...['-f', 'lavfi', '-i', 'sine=duration=4'],
      ...['-map', '0:v', '-map', '1:a', '-map', '1:a'],
      ...['-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le'],
      ...['-x265-params', 'log-level=error', '-c:a', 'ac3', '-ac', '6', path],
    ])
    const outputPath = join(folder, 'video.mp4')
    execFileSync(
      FFMPEG,
      buildOfflineCopyArgv({
        path,
        video: {
          ...{ stream: 0, codec: 'h264', rendition: '480p', tonemap: false },
          audio: [
            { stream: 1, convert: true, language: 'eng' },
            { stream: 2, convert: true, language: 'ita' },
          ],
          outputPath,
        },
        subtitles: [],
      }),
    )
    const said = spawnSync(FFMPEG, ['-hide_banner', '-i', outputPath], { encoding: 'utf8' }).stderr
    expect(said).toMatch(
      /Video: h264 \(High\).*yuv420p.*, 852x480|Video: h264 \(High\).*yuv420p.*, 854x480/,
    )
    expect(said.match(/Audio: aac.*stereo/g)).toHaveLength(2)
    expect(said).toMatch(/\(ita\).*Audio: aac/)
    expect(said).not.toContain('hevc')
  })

  it('names the tone mapping only for an HDR source', () => {
    const argv = (tonemap: boolean) =>
      buildOfflineCopyArgv({
        path: '/films/a.mkv',
        video: {
          ...{ stream: 0, codec: 'h264', rendition: '720p', tonemap },
          ...{ audio: [], outputPath: '/out/video.mp4' },
        },
        subtitles: [],
      }).join(' ')
    expect(argv(true)).toContain('tonemap=')
    expect(argv(false)).not.toContain('tonemap')
    expect(argv(false)).toContain('-maxrate 3872k')
    expect(argv(false)).not.toContain('-c:v copy')
    // The decoder's threads before the file, then the filters' and the encoder's: each bounded.
    expect(argv(false)).toMatch(
      /-threads \d+ -i \/films\/a\.mkv .*-filter_threads \d+ .*-threads \d+ /,
    )
    expect(argv(false)).toContain('-vf bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=')
  })
})
