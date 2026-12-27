/** The word of a recorded field: the vocabulary first, then the fields that are no trigger (planning#1422). */
import { describe, expect, it } from 'vitest'
import { fieldWord } from '../vocab-words'

describe('fieldWord', () => {
  it.each([
    ['lowFood', 'Food low'],
    ['foodLevel', 'Food level'],
    ['food1', 'Hopper 1'],
    ['eating', null],
  ])('names the %s of a pet feeder %s', (field, word) => {
    expect(fieldWord('pet-feeder', field, 'en')).toBe(word)
  })
})
