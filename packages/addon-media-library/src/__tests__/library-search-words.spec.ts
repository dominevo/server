import { describe, expect, it } from 'vitest'
import { placeInTitle, searchNeedle } from '../library-search.js'
import { foldTitle } from '../naming.js'

const place = (title: string, typed: string): number | null =>
  placeInTitle(foldTitle(title), searchNeedle(typed))

describe('a title is found without typing the signs between its words', () => {
  it.each([
    ['Night-Harbour', 'night harbour', 0],
    ['Night-Harbour', 'nightharbour', 2],
    ['Night-Harbour: Part Two', 'harbour part', 1],
    ['L’Été Noir', "l'ete", 0],
    ['Night Harbour', 'night-harbour', 0],
    ['The Night-Harbour', 'night harbour', 1],
  ])('%s, typed %s', (title, typed, expected) => {
    expect(place(title, typed)).toBe(expected)
  })

  it('keeps an exact spelling ahead of a looser one', () => {
    expect(place('Night-Harbour', 'night-h')).toBe(0)
    expect(place('Midnight', 'night')).toBe(2)
  })

  it('does not join words for a short text, nor from the middle of a title', () => {
    expect(place('Is It', 'sit')).toBeNull()
    expect(place('Our Is It Ends', 'isit')).toBeNull()
  })

  it('looks for a text made of signs only as it is typed', () => {
    expect(place('Wait...', '...')).toBe(2)
    expect(place('Wait', '...')).toBeNull()
  })
})
