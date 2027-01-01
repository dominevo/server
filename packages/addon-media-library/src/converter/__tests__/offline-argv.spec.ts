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
