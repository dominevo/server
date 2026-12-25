import { describe, expect, it } from 'vitest'
import { readCertification } from '../certifications.js'

const age = (certification: string, country: string | null): number | string => {
  const reading = readCertification(certification, country)
  return reading.kind === 'age' ? reading.age : reading.kind
}

describe('the age a rating stands for', () => {
  it.each([
    ['US', { G: 0, PG: 10, 'PG-13': 13, R: 17, 'NC-17': 18 }],
    ['US', { 'TV-Y': 0, 'TV-Y7': 7, 'TV-G': 0, 'TV-PG': 10, 'TV-14': 14, 'TV-MA': 17 }],
    ['IT', { T: 0, '6+': 6, VM12: 12, '14+': 14, VM14: 14, '18+': 18, VM18: 18 }],
    ['GB', { U: 0, PG: 8, '12': 12, '12A': 12, '15': 15, '18': 18, R18: 18 }],
    ['DE', { '0': 0, '6': 6, '12': 12, '16': 16, '18': 18, 'FSK 16': 16 }],
    ['FR', { U: 0, TP: 0, '10': 10, '-12': 12, '16': 16, '18': 18 }],
    ['ES', { A: 0, APTA: 0, TP: 0, '7': 7, '12': 12, '16': 16, '18': 18, X: 18 }],
    ['PT', { 'M/3': 3, 'M/6': 6, 'M/12': 12, 'M/14': 14, 'M/16': 16, 'M/18': 18 }],
    ['BR', { L: 0, '10': 10, '12': 12, '14': 14, '16': 16, '18': 18 }],
    ['CA', { G: 0, PG: 10, '14A': 14, '18A': 18, R: 18, C8: 8, '14+': 14 }],
    ['AU', { G: 0, PG: 10, M: 15, 'MA 15+': 15, 'MA15+': 15, 'R 18+': 18 }],
    ['JP', { G: 0, PG12: 12, 'R15+': 15, 'R18+': 18 }],
    ['IN', { U: 0, 'U/A': 12, 'UA 16+': 16, A: 18 }],
    ['NL', { AL: 0, '6': 6, '9': 9, '12': 12, '16': 16 }],
    ['FI', { S: 0, 'K-7': 7, 'K-16': 16, K18: 18 }],
  ] as const)('%s', (country, ratings) => {
    const read = Object.fromEntries(Object.keys(ratings).map((text) => [text, age(text, country)]))
    expect(read).toEqual(ratings)
  })

  it('the same letter is read in the country that wrote it', () => {
    expect([age('A', 'ES'), age('A', 'DK'), age('A', 'IN')]).toEqual([0, 0, 18])
    expect([age('M', 'AU'), age('M', 'NZ')]).toEqual([15, 16])
  })

  it('without its country a text has the strictest age any country gives it', () => {
    expect([age('A', null), age('M', null), age('R', null), age('T', null)]).toEqual([
      18, 16, 18, 0,
    ])
  })

  it('case and spaces do not matter', () => {
    expect([age(' pg-13 ', 'US'), age('tv-ma', 'us')]).toEqual([13, 17])
  })

  it('a title nobody rated is unrated', () => {
    for (const text of ['', '  ', 'NR', 'UR', 'Not Rated', 'Unrated', 'E'])
      expect(age(text, 'US'), text).toBe('unrated')
    expect(readCertification(null, 'US')).toEqual({ kind: 'unrated' })
  })

  it('a text no table holds is unknown, never an age and never 0', () => {
    for (const text of ['ZZ-9', 'Approved?', '99', '180', 'constructor', '__proto__'])
      expect(age(text, 'US'), text).toBe('unknown')
  })
})
