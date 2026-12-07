import { describe, expect, it } from 'vitest'
import { hashKey, isItemId, itemId } from '../naming.js'

describe('isItemId', () => {
  it('accepts every id the library builds, albums and videos included', () => {
    const key = hashKey('/videos/channel/2024-01-01 - clip [abc].mp4')
    for (const letter of ['s', 'm', 'e', 'a', 'v'] as const) {
      expect(isItemId(itemId('folder', letter, key))).toBe(true)
    }
    expect(isItemId(itemId('arr-series', 'e', 42))).toBe(true)
  })

  it('refuses a letter no item kind uses and a path-like key', () => {
    expect(isItemId('folder:x:abc')).toBe(false)
    expect(isItemId('folder:v:../etc')).toBe(false)
  })
})
