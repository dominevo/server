import { describe, expect, it } from 'vitest'
import { buildFfmpegArgs, type FfmpegInvocation } from '../ffmpeg/invocation.js'

/** A stretch of a film copied from the middle, as the conversion addon asks for it. */
const FILM: FfmpegInvocation = {
  logLevel: 'error',
  decodeHwAccel: null,
  input: { url: '/films/a.mkv', startSec: 13.5 },
  streamMaps: { video: '0:0', audio: '0:2' },
  video: { kind: 'copy', codecTag: 'hvc1' },
  audio: { kind: 'encode', codec: 'aac', bitrateKbps: 192, channels: 2, dropBeforeZero: true },
  threadCount: 2,
  outputArgs: [],
  sink: { kind: 'stdout', container: 'mp4', fragmentMs: 500, cut: 'part', timeline: 'source' },
}

const after = (args: readonly string[], flag: string): string | undefined =>
  args[args.indexOf(flag) + 1]

describe('a film copied from the middle', () => {
  const args = buildFfmpegArgs(FILM)
  const input = args.indexOf('-i')

  it('seeks on the INPUT side, in the file own time, and does not trim the sound', () => {
    expect(after(args, '-ss')).toBe('13.500')
    expect(after(args, '-seek_timestamp')).toBe('1')
    for (const flag of ['-ss', '-seek_timestamp', '-noaccurate_seek'])
      expect(args.indexOf(flag)).toBeLessThan(input)
    expect(args.indexOf('-ss')).toBeGreaterThan(-1)
  })

  it('no start is no seek: 0 is where the file begins', () => {
    const whole = buildFfmpegArgs({ ...FILM, input: { url: '/films/a.mkv' } })
    expect(whole).not.toContain('-ss')
    expect(whole).not.toContain('-noaccurate_seek')
  })

  it('keeps the source timestamps, in a header every start writes alike', () => {
    expect(args).toContain('-copyts')
    expect(after(args, '-avoid_negative_ts')).toBe('disabled')
    const flags = after(args, '-movflags')?.split('+').filter(Boolean)
    // Without the discontinuity flag every run starts at 0; without signed offsets the picture is
    // late by the reorder delay; without the late header copied AC-3 is refused by the muxer.
    expect(flags).toEqual([
      'frag_keyframe',
      'delay_moov',
      'default_base_moof',
      'frag_discont',
      'negative_cts_offsets',
    ])
    expect(after(args, '-frag_duration')).toBe('500000')
  })

  it('names its streams, tags the copied picture and drops sound from before 0', () => {
    expect(args.join(' ')).toContain('-map 0:0 -c:v copy -tag:v hvc1')
    expect(args.join(' ')).toContain('-map 0:2 -c:a aac')
    expect(after(args, '-bsf:a')).toBe('noise=drop=lt(pts\\,0)')
    const copied = buildFfmpegArgs({ ...FILM, audio: { kind: 'copy', dropBeforeZero: true } })
    expect(after(copied, '-bsf:a')).toBe('noise=drop=lt(pts\\,0)')
  })

  it('a live fragment plane is untouched', () => {
    const live = buildFfmpegArgs({
      ...FILM,
      input: { url: 'rtsp://x' },
      streamMaps: undefined,
      video: { kind: 'copy' },
      audio: { kind: 'copy' },
      sink: { kind: 'stdout', container: 'mp4', fragmentMs: 500, cut: 'part' },
    })
    expect(after(live, '-movflags')).toBe('+frag_keyframe+empty_moov+default_base_moof')
    for (const flag of ['-copyts', '-bsf:a', '-map', '-tag:v']) expect(live).not.toContain(flag)
  })
})
