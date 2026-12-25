import { describe, expect, it } from 'vitest'
import { acceptedFormats, readSink, takesContentType, takesNoVideo } from '../formats.js'

const PLAINEST = {
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac'],
  subtitleFormats: [],
  maxHeight: 1080,
  hdr: false,
}

describe('the formats a renderer lists', () => {
  it.each([
    ['nothing', ''],
    ['noise', 'hello,::,rtsp-rtp-udp:*:video/mp4:*'],
    ['anything', 'http-get:*:*:*'],
    ['any video', 'http-get:*:video/*:*'],
  ])('a renderer that says %s is assumed to take the plainest film', (_what, list) => {
    const sink = readSink(list)
    expect(acceptedFormats(sink)).toEqual({ formats: PLAINEST, source: 'assumed' })
    expect(takesContentType(sink, 'video/mp4')).toBe(true)
    expect(takesContentType(sink, 'video/x-matroska')).toBe(false)
    expect(takesNoVideo(sink)).toBe(false)
  })

  it('claims a codec only when the renderer names it', () => {
    const plain = acceptedFormats(readSink('http-get:*:video/mp4:*'))
    expect(plain).toEqual({ formats: PLAINEST, source: 'declared' })
    const rich = acceptedFormats(
      readSink(
        [
          'http-get:*:video/mp4:DLNA.ORG_PN=HEVC_MP4_MP_UHD_EAC3;DLNA.ORG_OP=01',
          'http-get:*:video/x-matroska:*',
          'http-get:*:audio/ac3:*',
          'http-get:*:text/vtt:*',
        ].join(','),
      ),
    ).formats
    expect(rich).toEqual({
      containers: ['mp4', 'mkv'],
      videoCodecs: ['h264', 'hevc'],
      audioCodecs: ['aac', 'eac3', 'ac3'],
      subtitleFormats: ['webvtt'],
      maxHeight: 2160,
      hdr: false,
    })
  })

  it('a renderer that lists video but no mp4 is not said to take mp4', () => {
    const sink = readSink('http-get:*:video/mpeg:DLNA.ORG_PN=MPEG_PS_PAL')
    expect(acceptedFormats(sink).formats.containers).toEqual([])
    expect(takesContentType(sink, 'video/mp4')).toBe(false)
  })

  it('tells a speaker from a TV', () => {
    const speaker = readSink('http-get:*:audio/mpeg:*,http-get:*:audio/mp4:*')
    expect(takesNoVideo(speaker)).toBe(true)
    expect(acceptedFormats(speaker).formats.containers).toEqual([])
    expect(takesContentType(speaker, 'audio/mpeg')).toBe(true)
  })

  it('keeps an entry with an escaped comma whole', () => {
    const list = 'http-get:*:video/mp4:X=a\\,http-get:*:video/x-matroska:*'
    expect(readSink(list).entries.map((e) => e.mime)).toEqual(['video/mp4'])
  })
})
