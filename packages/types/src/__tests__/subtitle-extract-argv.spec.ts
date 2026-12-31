import { describe, expect, it } from 'vitest'
import { buildSubtitleExtractArgv } from '../ffmpeg/subtitle-extract.js'

describe('the argv that reads one stretch of subtitles', () => {
  const tracks = [
    { stream: 2, format: 'ass' as const, outputPath: '/t/a.ass' },
    { stream: 3, format: 'srt' as const, outputPath: '/t/b.srt' },
  ]
  const argv = buildSubtitleExtractArgv({
    ...{ path: '/f.mkv', videoStream: 0, fromSec: 30, toSec: 120 },
    tracks,
  }).join(' ')

  it('seeks to the stretch, keeps the film’s times and writes every track at once', () => {
    expect(argv).toContain('-protocol_whitelist file -ss 30.000 -to 120.000 -copyts -i /f.mkv')
    expect(argv).toContain('-map 0:2 -c:s copy -f ass /t/a.ass')
    expect(argv).toContain('-map 0:3 -c:s srt -f srt /t/b.srt')
  })

  it('copies the picture to nowhere, which is what ends the read', () => {
    expect(argv.endsWith('-map 0:0 -c copy -f null -')).toBe(true)
  })

  it('does not seek for the first stretch', () => {
    const first = buildSubtitleExtractArgv({
      ...{ path: '/f.mkv', videoStream: 0, fromSec: 0, toSec: 60 },
      tracks,
    })
    expect(first).not.toContain('-ss')
  })
})
