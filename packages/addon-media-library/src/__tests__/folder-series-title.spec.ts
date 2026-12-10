import { describe, expect, it } from 'vitest'
import { folderItems } from '../folder-items.js'
import { episodeRangeOf, guessFromFilename } from '../naming.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}

describe('series title from a folder that carries a year', () => {
  it('prefers the folder title over a file-name prefix with a language tag', async () => {
    const out = await folderItems(
      '/lib',
      [
        '/lib/X (2026)/Season 01/X (ITA) - S01E01.mp4',
        '/lib/X (2026)/Season 01/X (ITA) - S01E02.mp4',
      ],
      NO_DISK,
    )
    const series = out.find((item) => item.kind === 'series')
    expect(series?.title).toBe('X')
    expect(series?.year).toBe(2026)
  })

  it('prefers the folder title even when the file names say something else', async () => {
    const out = await folderItems('/lib', ['/lib/X (2026)/Season 01/Other - S01E01.mp4'], NO_DISK)
    expect(out.find((item) => item.kind === 'series')?.title).toBe('X')
  })

  it('strips a language tag from a file-name title, keeps a bracket that is not a tag', () => {
    expect(guessFromFilename('X (ITA) - S01E01.mp4', '').title).toBe('X')
    expect(guessFromFilename('X [SUB ITA] - S01E01.mp4', '').title).toBe('X')
    expect(guessFromFilename('X (SUB-ITA) - S01E01.mp4', '').title).toBe('X')
    expect(guessFromFilename('X (Multi) - S01E01.mp4', '').title).toBe('X')
    expect(guessFromFilename('X (Part 2) - S01E01.mp4', '').title).toBe('X (Part 2)')
    expect(guessFromFilename('X (2026)', '')).toMatchObject({
      title: 'X',
      year: 2026,
    })
  })
})

describe('release tags on a movie title', () => {
  it('leaves a movie title alone: its tag is not stripped', () => {
    expect(guessFromFilename('X (ITA).mkv', '').title).toBe('X (ITA)')
  })
})

describe('four-digit episode numbers', () => {
  it('reads S22E1089 as episode 1089 and leaves S01E01 alone', () => {
    expect(guessFromFilename('X - S22E1089.mkv', '')).toMatchObject({
      seasonNumber: 22,
      episodeNumber: 1089,
    })
    expect(guessFromFilename('X - S01E01.mkv', '')).toMatchObject({
      episodeNumber: 1,
    })
    expect(episodeRangeOf('X.S22E1089.mkv')).toEqual([1089])
    expect(episodeRangeOf('X.S01E01.mkv')).toEqual([1])
  })

  it('does not read a year in a title as an episode', () => {
    const guess = guessFromFilename('Movie 2019 1080p.mkv', '')
    expect(guess.kind).toBe('movie')
    expect(guess.episodeNumber).toBeNull()
  })
})
