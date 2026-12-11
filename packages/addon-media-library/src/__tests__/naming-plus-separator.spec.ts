import { describe, expect, it } from 'vitest'
import { guessFromFilename } from '../naming.js'

describe("'+' between words in a file name", () => {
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
    const guess = guessFromFilename('Fate+stay+night+S01E05+1080p.mkv', '')
    expect(guess).toMatchObject({
      kind: 'episode',
      title: 'Fate stay night',
      seasonNumber: 1,
      episodeNumber: 5,
    })
  })

  it('keeps a + that has spaces around it readable', () => {
    const guess = guessFromFilename('Love + Death 2019.mkv', '')
    expect(guess.title).toBe('Love + Death')
    expect(guess.year).toBe(2019)
  })

  it('reads a year bracketed by + at the end', () => {
    expect(guessFromFilename('Alpha+Beat+(2010)+.mkv', '').year).toBe(2010)
  })
})
