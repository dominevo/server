import { describe, expect, it } from 'vitest'
import { episodeRangeOf } from '../naming.js'

describe('episodeRangeOf', () => {
  it('reads the three multi-episode forms', () => {
    expect(episodeRangeOf('Show.S01E01E02.mkv')).toEqual([1, 2])
    expect(episodeRangeOf('Show.S01E01-E03.mkv')).toEqual([1, 2, 3])
    expect(episodeRangeOf('Show.S01E01-02.mkv')).toEqual([1, 2])
  })

  it('answers one episode for a single file, a release tag, a descending or a too wide range', () => {
    expect(episodeRangeOf('Show.S01E04.mkv')).toEqual([4])
    expect(episodeRangeOf('Show.S01E04-1080p.mkv')).toEqual([4])
    expect(episodeRangeOf('Show.S01E04-720p.mkv')).toEqual([4])
    expect(episodeRangeOf('Show.S01E05-E02.mkv')).toEqual([5])
    expect(episodeRangeOf('Show.S01E01-E40.mkv')).toEqual([1])
  })

  it('answers nothing without a season marker', () => {
    expect(episodeRangeOf('Show 1x02.mkv')).toEqual([])
  })
})
