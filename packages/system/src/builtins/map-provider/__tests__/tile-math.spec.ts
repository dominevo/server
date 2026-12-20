/**
 * The one place a tile address is judged (planning#1383): z/x/y are plain decimal integers
 * inside the grid, nothing else of a path ever reaches an upstream URL.
 *
 * Disarm: drop the `x < side && y < side` bound and the out-of-grid rows pass; loosen DECIMAL to
 * `\d+` and the leading-zero / traversal rows pass.
 */
import { describe, expect, it } from 'vitest'
import { fillTemplate, isTileTemplate, parseTileAddress, worldPixel, worldPosition } from '../tile-math.js'

describe('parseTileAddress', () => {
  it('accepts a tile inside the grid', () => {
    expect(parseTileAddress(['5', '17', '10'])).toEqual({ z: 5, x: 17, y: 10 })
    expect(parseTileAddress(['0', '0', '0'])).toEqual({ z: 0, x: 0, y: 0 })
    expect(parseTileAddress(['19', '524287', '524287'])).toEqual({ z: 19, x: 524287, y: 524287 })
  })

  it.each([
    [['5', '32', '0'], 'x past 2^z - 1'],
    [['5', '0', '32'], 'y past 2^z - 1'],
    [['20', '0', '0'], 'z past the deepest zoom'],
    [['-1', '0', '0'], 'negative'],
    [['1.5', '0', '0'], 'fraction'],
    [['05', '0', '0'], 'leading zero'],
    [['1', '0', '0.png'], 'a suffix'],
    [['..', '0', '0'], 'traversal'],
    [['1', '0'], 'too few segments'],
    [['1', '0', '0', '0'], 'too many segments'],
    [['1e2', '0', '0'], 'exponent'],
    [['', '0', '0'], 'empty'],
  ])('refuses %j (%s)', (segments) => {
    expect(parseTileAddress(segments)).toBeNull()
  })

  it('honours a lower deepest zoom', () => {
    expect(parseTileAddress(['10', '0', '0'], 9)).toBeNull()
  })
})

describe('templates', () => {
  it('fills three integers and nothing else', () => {
    expect(fillTemplate('https://t.example.test/{z}/{x}/{y}.png', { z: 3, x: 4, y: 5 })).toBe(
      'https://t.example.test/3/4/5.png',
    )
  })

  it('needs all three placeholders and an http(s) address', () => {
    expect(isTileTemplate('https://t.example.test/{z}/{x}/{y}.png')).toBe(true)
    expect(isTileTemplate('https://t.example.test/{z}/{x}.png')).toBe(false)
    expect(isTileTemplate('file:///{z}/{x}/{y}')).toBe(false)
    expect(isTileTemplate('not a url {z}{x}{y}')).toBe(false)
  })
})

describe('world pixels', () => {
  it('round-trips a position', () => {
    const p = worldPixel(45.07, 7.68, 14)
    const back = worldPosition(p.x, p.y, 14)
    expect(back.latitude).toBeCloseTo(45.07, 6)
    expect(back.longitude).toBeCloseTo(7.68, 6)
  })
})
