/** The subtitle renditions of the hub's stream, found in its playlists. */
import { describe, expect, it } from 'vitest'
import { piecesBetween, renditionPlaylistUrl, subtitlePieces } from '../media-hls-subtitles.js'

const MASTER = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="sub0.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian (forced, file)",URI="sub1.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1,SUBTITLES="subs"',
  'video.m3u8',
].join('\n')
const LIST = [
  '#EXTM3U',
  '#EXTINF:60.000000,',
  'sub1-0.vtt',
  '#EXTINF:60.000000,',
  'sub1-1.vtt',
  '#EXTINF:12.500000,',
  'sub1-2.vtt',
  '#EXT-X-ENDLIST',
].join('\n')
const BASE = 'https://hub.example/addon/media-transcode/stream/tok/index.m3u8'

describe('the renditions of a stream', () => {
  it('finds a rendition by the name the player reports, next to the master', () => {
    expect(renditionPlaylistUrl(MASTER, 'Italian (forced, file)', BASE)).toBe(
      'https://hub.example/addon/media-transcode/stream/tok/sub1.m3u8',
    )
    expect(renditionPlaylistUrl(MASTER, 'French', BASE)).toBeNull()
  })

  it('reads the pieces with their place on the film', () => {
    const pieces = subtitlePieces(LIST, BASE)
    expect(pieces.map((p) => [p.startMs, p.endMs])).toEqual([
      [0, 60_000],
      [60_000, 120_000],
      [120_000, 132_500],
    ])
    expect(pieces[1]!.url).toBe('https://hub.example/addon/media-transcode/stream/tok/sub1-1.vtt')
  })

  it('names the pieces a stretch of the film touches', () => {
    const pieces = subtitlePieces(LIST, BASE)
    expect(piecesBetween(pieces, 55_000, 85_000).map((p) => p.startMs)).toEqual([0, 60_000])
    expect(piecesBetween(pieces, 125_000, 155_000).map((p) => p.startMs)).toEqual([120_000])
  })
})
