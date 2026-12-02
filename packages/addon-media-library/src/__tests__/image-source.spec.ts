import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createFfmpegFrameGrabber,
  createLimiter,
  frameGrabArgs,
  isRemoteUrl,
} from '../image-source.js'

const FFMPEG = '/opt/homebrew/bin/ffmpeg'

describe('frame grab', () => {
  it('seeks to 15 percent of the duration, one scaled frame, JPEG on stdout', () => {
    const args = frameGrabArgs('/tv/a.mkv', 600_000)
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '90'])
    expect(args).toContain('scale=480:-2')
    expect(args.at(-1)).toBe('pipe:1')
    expect(frameGrabArgs('/tv/a.mkv', null)).toContain('10')
    expect(args[args.indexOf('-i') + 1]).toBe('file:/tv/a.mkv')
    expect(frameGrabArgs('-evil.mkv', null)).not.toContain('-evil.mkv')
  })

  it('accepts only an absolute https URL as remote', () => {
    expect(isRemoteUrl('https://artworks.example.com/a.jpg')).toBe(true)
    for (const bad of ['http://x.test/a.jpg', '/MediaCover/1/a.jpg', 'ftp://x/a', 'https://']) {
      expect(isRemoteUrl(bad)).toBe(false)
    }
  })

  it('runs at most N tasks at once', async () => {
    const limit = createLimiter(2, 100)
    let running = 0
    let peak = 0
    const task = async (): Promise<void> => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((done) => setTimeout(done, 10))
      running -= 1
    }
    await Promise.all(Array.from({ length: 6 }, () => limit(task)))
    expect(peak).toBe(2)
  })

  it.skipIf(!existsSync(FFMPEG))(
    'cuts a real JPEG from a real file and refuses a missing one',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'dominevo-frame-'))
      try {
        const file = join(dir, 'a.mp4')
        execFileSync(FFMPEG, [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc=d=3:s=640x360:r=10',
          file,
        ])
        const grab = createFfmpegFrameGrabber(FFMPEG)
        const jpeg = await grab(file, 3000)
        expect(jpeg[0]).toBe(0xff)
        expect(jpeg[1]).toBe(0xd8)
        await expect(grab(join(dir, 'missing.mp4'), null)).rejects.toThrow()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
})
