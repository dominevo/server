import { describe, expect, it } from 'vitest'
import { buildFilmPlaylist, parseResource } from '../playlist.js'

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
