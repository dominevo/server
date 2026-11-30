import { describe, expect, it } from 'vitest'
import { sourceHash } from '../source-hash.js'

describe('sourceHash', () => {
  it.each([
    ['', '811c9dc5'],
    ['a', 'e40c292c'],
    ['foobar', 'bf9cf968'],
    ['Turn on', '65a0c5a7'],
    ['Accensione è', '5eb94ee6'],
    ['Switch on {name}', 'b4e7ef3f'],
  ])('hashes %j to the pinned FNV-1a vector %s', (text, hash) => {
    expect(sourceHash(text)).toBe(hash)
  })

  it('is eight lower-case hex characters and changes with one character', () => {
    expect(sourceHash('Turn on')).toMatch(/^[0-9a-f]{8}$/)
    expect(sourceHash('Turn on.')).not.toBe(sourceHash('Turn on'))
  })
})
