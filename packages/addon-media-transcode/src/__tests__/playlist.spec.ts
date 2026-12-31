import { describe, expect, it } from 'vitest'
import {
  buildFilmPlaylist,
  buildMasterPlaylist,
  buildSubtitlePlaylist,
  parseResource,
} from '../playlist.js'

describe('the playlist of a film', () => {
  const text = buildFilmPlaylist([0, 6.006, 14.5], 21)

  it('names the whole film, with its end and its real lengths', () => {
    expect(text.split('\n')).toEqual([
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-TARGETDURATION:9',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      '#EXT-X-MAP:URI="init.mp4"',
      ...['#EXTINF:6.006000,', 's0.m4s', '#EXTINF:8.494000,', 's1.m4s'],
      ...['#EXTINF:6.500000,', 's2.m4s', '#EXT-X-ENDLIST', ''],
    ])
  })

  it('is as long as the film, for twenty thousand segments too', () => {
    const starts = Array.from({ length: 20_000 }, (_, i) => i * 0.7)
    const long = buildFilmPlaylist(starts, 14_010.5)
    const sum = [...long.matchAll(/#EXTINF:([\d.]+)/g)].reduce((all, m) => all + Number(m[1]), 0)
    expect(sum).toBeCloseTo(14_010.5, 1)
  })

  it('reads back its own names and nothing else', () => {
    expect(parseResource('index.m3u8')).toEqual({ kind: 'playlist' })
    expect(parseResource('init.mp4')).toEqual({ kind: 'init' })
    expect(parseResource('s12.m4s')).toEqual({ kind: 'segment', index: 12 })
    for (const name of ['', 's.m4s', 's01.m4s', 's-1.m4s', 's1.m4s.part', '..', 's1e3.m4s'])
      expect(parseResource(name)).toBeNull()
  })
})

describe('the playlists of a film with subtitles', () => {
  const embedded = { kind: 'embedded' as const, stream: 2, format: 'ass' as const }

  it('a master names every rendition, none as a default, and the picture once', () => {
    const master = buildMasterPlaylist(
      [
        { name: 'Italian', language: 'it', forced: false, source: embedded },
        { name: 'Subtitles (forced)', language: null, forced: true, source: embedded },
      ],
      4_000_000,
    )
    expect(master.split('\n')).toEqual([
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",LANGUAGE="it",DEFAULT=NO,AUTOSELECT=NO,FORCED=NO,URI="sub0.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Subtitles (forced)",DEFAULT=NO,AUTOSELECT=NO,FORCED=YES,URI="sub1.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=4000000,SUBTITLES="subs",CLOSED-CAPTIONS=NONE',
      'video.m3u8',
      '',
    ])
  })

  it('the master says the size and the range of the picture when they are known', () => {
    const one = [{ name: 'Italian', language: 'it', forced: false, source: embedded }]
    const line = (facts: Parameters<typeof buildMasterPlaylist>[2]): string | undefined =>
      buildMasterPlaylist(one, 4_000_000, facts)
        .split('\n')
        .find((l) => l.startsWith('#EXT-X-STREAM-INF'))
    expect(line({ resolution: { width: 3840, height: 2160 }, videoRange: 'PQ' })).toBe(
      '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=3840x2160,VIDEO-RANGE=PQ,SUBTITLES="subs",CLOSED-CAPTIONS=NONE',
    )
    expect(line({ videoRange: 'SDR' })).toBe(
      '#EXT-X-STREAM-INF:BANDWIDTH=4000000,VIDEO-RANGE=SDR,SUBTITLES="subs",CLOSED-CAPTIONS=NONE',
    )
  })

  it('a rendition is a whole-film playlist of one-minute pieces', () => {
    expect(buildSubtitlePlaylist(1, 130.5).split('\n')).toEqual([
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-TARGETDURATION:60',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      ...['#EXTINF:60.000000,', 'sub1-0.vtt', '#EXTINF:60.000000,', 'sub1-1.vtt'],
      ...['#EXTINF:10.500000,', 'sub1-2.vtt', '#EXT-X-ENDLIST', ''],
    ])
  })

  it('reads back those names', () => {
    expect(parseResource('video.m3u8')).toEqual({ kind: 'video' })
    expect(parseResource('sub3.m3u8')).toEqual({ kind: 'subtitle-playlist', track: 3 })
    expect(parseResource('sub3-12.vtt')).toEqual({ kind: 'cues', track: 3, piece: 12 })
    for (const name of ['sub.m3u8', 'sub03.m3u8', 'sub3-.vtt', 'sub3.vtt', '../sub0.m3u8'])
      expect(parseResource(name)).toBeNull()
  })
})
