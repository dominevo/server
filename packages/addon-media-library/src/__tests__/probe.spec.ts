import { describe, expect, it } from 'vitest'
import { parseFfmpegReport } from '../probe.js'

const REPORT = `Input #0, matroska,webm, from '/mnt/tv/a.mkv':
  Duration: 00:42:10.50, start: 0.000000, bitrate: 5000 kb/s
  Stream #0:0(eng): Video: hevc (Main 10), yuv420p10le(tv, bt2020nl/bt2020/smpte2084), 3840x2160 [SAR 1:1 DAR 16:9], 23.98 fps, 23.98 tbr (default)
      Side data:
        DOVI configuration record: version: 1.0, profile: 8
  Stream #0:1(ita): Audio: eac3, 48000 Hz, 5.1(side), fltp, 640 kb/s (default)
  Stream #0:2(eng): Audio: aac (LC), 48000 Hz, stereo, fltp
  Stream #0:3(eng): Subtitle: subrip (forced)
  Stream #0:4: Subtitle: ass
At least one output file must be specified`

describe('parseFfmpegReport', () => {
  const result = parseFfmpegReport(REPORT)

  it('reads the container and duration', () => {
    expect(result.container).toBe('mkv')
    expect(result.durationMs).toBe(2_530_500)
  })

  it('reads video codec, profile, bit depth, HDR format and size', () => {
    expect(result.streams[0]).toMatchObject({
      kind: 'video',
      codec: 'hevc',
      profile: 'Main 10',
      bitDepth: 10,
      hdr: 'dolby-vision',
      width: 3840,
      height: 2160,
      language: 'eng',
      isDefault: true,
    })
  })

  it('reads audio channels, language and default', () => {
    expect(result.streams[1]).toMatchObject({
      kind: 'audio',
      codec: 'eac3',
      channels: 6,
      language: 'ita',
      isDefault: true,
    })
    expect(result.streams[2]).toMatchObject({
      codec: 'aac',
      profile: 'LC',
      channels: 2,
      isDefault: false,
    })
  })

  it('reads subtitles, forced, and an undetermined language as null', () => {
    expect(result.streams[3]).toMatchObject({
      kind: 'subtitle',
      codec: 'subrip',
      profile: null,
      isForced: true,
    })
    expect(result.streams[4]).toMatchObject({
      language: null,
      isForced: false,
    })
  })

  it('tells HDR10 from HLG and leaves SDR null; an unreadable report has no duration, never zero', () => {
    const hdr10 = parseFfmpegReport(
      "Input #0, mov,mp4, from 'x':\n  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nl/bt2020/smpte2084), 1920x1080",
    )
    expect(hdr10.streams[0]?.hdr).toBe('hdr10')
    expect(hdr10.container).toBe('mp4')
    const sdr = parseFfmpegReport(
      '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1280x720',
    )
    expect(sdr.streams[0]).toMatchObject({ hdr: null, bitDepth: 8 })
    const none = parseFfmpegReport('garbage')
    expect(none).toEqual({ container: null, durationMs: null, streams: [], chapters: [] })
  })
})

// Three tracks of one language told apart only by their own titles, then the fonts they use.
const TITLED = `Input #0, matroska,webm, from '/mnt/tv/b.mkv':
  Metadata:
    title           : The container's own title
  Duration: 00:24:00.00, start: 0.000000, bitrate: 2000 kb/s
  Chapters:
    Chapter #0:0: start 0.000000, end 90.000000
      Metadata:
        title           : A chapter
  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080 (default)
    Metadata:
      title           : The picture's title
  Stream #0:1(jpn): Audio: aac (LC), 48000 Hz, stereo, fltp (default)
    Metadata:
      title           : Stereo mix
      BPS             : 128000
  Stream #0:2(chi): Subtitle: ass (default)
    Metadata:
      title           : chs[AAA]
  Stream #0:3(chi): Subtitle: subrip
    Metadata:
      title           : chs[BBB]
  Stream #0:4(chi): Subtitle: subrip (hearing impaired)
    Metadata:
      title           : cht[BBB]
  Stream #0:5(eng): Subtitle: subrip (forced)
  Stream #0:6: Attachment: ttf
    Metadata:
      filename        : font.ttf
      title           : A font
  Stream #0:7: Attachment: otf
    Metadata:
      title           : Another font
At least one output file must be specified`

describe("a stream's own title", () => {
  const { streams, chapters } = parseFfmpegReport(TITLED)

  it('is read for sound and subtitle tracks; the picture, fonts, chapters and container give none', () => {
    expect(streams.map((stream) => [stream.index, stream.title])).toEqual([
      [0, null],
      [1, 'Stereo mix'],
      [2, 'chs[AAA]'],
      [3, 'chs[BBB]'],
      [4, 'cht[BBB]'],
      [5, null],
    ])
    expect(chapters[0]?.title).toBe('A chapter')
  })

  it('says which tracks are for the hearing impaired', () => {
    expect(streams.map((stream) => stream.isHearingImpaired)).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
    ])
  })
})
