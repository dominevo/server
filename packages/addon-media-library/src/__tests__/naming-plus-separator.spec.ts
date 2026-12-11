import { describe, expect, it } from 'vitest'
import { folderItems } from '../folder-items.js'
import { guessFromFilename } from '../naming.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}

describe("'+' between words in a file name with no whitespace", () => {
  it('reads a movie whose words are joined by + and drops the tail after the year', () => {
    const guess = guessFromFilename(
      'Harry+Potter+e+la+pietra+filosofale+2001+HD+-+Altadefin.mkv',
      '',
    )
    expect(guess.title).toBe('Harry Potter e la pietra filosofale')
    expect(guess.year).toBe(2001)
    expect(guess.kind).toBe('movie')
  })

  it('reads an episode whose series name is joined by +', () => {
    expect(guessFromFilename('Fate+stay+night+S01E05+1080p.mkv', '')).toMatchObject({
      kind: 'episode',
      title: 'Fate stay night',
      seasonNumber: 1,
      episodeNumber: 5,
    })
  })

  it('keeps every + of a name that already has spaces', () => {
    expect(guessFromFilename('C++ Primer.mkv', '').title).toBe('C++ Primer')
    expect(guessFromFilename('Love +Death 2019.mkv', '')).toMatchObject({
      title: 'Love +Death',
      year: 2019,
    })
    expect(guessFromFilename('Love + Death 2019.mkv', '').title).toBe('Love + Death')
  })

  it('leaves a name without + as it was', () => {
    expect(guessFromFilename('Movie.2019.mkv', '')).toMatchObject({ title: 'Movie', year: 2019 })
  })
})

describe("the series id of a '+' name", () => {
  // Pinned from the parse before '+' separated words: a rescan must not re-key the series.
  const LEGACY_ID = 'folder:s:8e20f51dd5a8bcef'

  it('stays the id the catalogue already holds, while the title is cleaned', async () => {
    for (const paths of [
      ['/lib/Fate+stay+night+S01E01.mkv', '/lib/Fate+stay+night+S01E02.mkv'],
      ['/lib/Fate+stay+night/Season 01/Fate+stay+night+S01E01.mkv'],
    ]) {
      const series = (await folderItems('/lib', paths, NO_DISK)).filter((i) => i.kind === 'series')
      expect(series.map((s) => s.id)).toEqual([LEGACY_ID])
      expect(series[0]?.title).toBe('Fate stay night')
    }
  })

  it("does not read a year out of a legacy '+' folder name", async () => {
    // Pinned from the parse before '+' separated words (a year there would re-key the series).
    const series = (
      await folderItems('/lib', ['/lib/Show+2019+HD/Season 01/Zed - S01E01.mkv'], NO_DISK)
    ).filter((i) => i.kind === 'series')
    expect(series.map((s) => s.id)).toEqual(['folder:s:5821b64a45156225'])
  })
})
