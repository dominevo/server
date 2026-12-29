/** The sizes of the whole card of a device, by what it is (planning#1695). */
import { TILE_KINDS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CARD_SIZES, cardScaleOf } from '../card-scales'
import { refitSize } from '../size-scale'

const words = (sizes: readonly { readonly w: number; readonly h: number }[]): string =>
  sizes.map(({ w, h }) => `${w}x${h}`).join(' ')

describe('the sizes of the whole card', () => {
  it.each([
    ['light', 'light', '4x4 4x5 4x6 6x5', '4x5'],
    ['cover', 'garage', '4x4 4x5 4x6 6x5', '4x5'],
    ['lock', 'lock', '4x4 4x5 6x4', '4x4'],
    ['alarm', 'alarm', '4x4 4x5 6x4', '4x4'],
    ['action', 'scene', '4x3 4x4 6x3', '4x3'],
    ['media', 'media', '4x5 4x6 4x7 6x6', '4x6'],
    ['weather', 'forecast', '4x4 4x5 6x4', '4x4'],
    ['weather', 'station', '4x6 4x7 4x8 6x7', '4x7'],
    ['energy', 'system', '4x10 4x11 4x12 6x11', '6x11'],
  ] as const)('%s, %s', (kind, role, sizes, start) => {
    const scale = cardScaleOf({ kind, role })
    expect(words(scale.sizes)).toBe(sizes)
    expect(words([scale.start])).toBe(start)
  })

  it.each(TILE_KINDS)('%s has one that fits a phone, and starts at one of its own', (kind) => {
    const { sizes, start } = cardScaleOf({ kind, role: kind })
    expect(sizes).toContainEqual(start)
    expect(sizes.some(({ w }) => w <= 4)).toBe(true)
    for (const one of sizes) expect(CARD_SIZES).toContainEqual(one)
  })

  it('keeps its height on a phone made from a wide page, before its device is read', () => {
    expect(refitSize(CARD_SIZES, { w: 4, h: 5 }, 4)).toEqual({ w: 4, h: 5 })
    expect(refitSize(CARD_SIZES, { w: 4, h: 11 }, 4)).toEqual({ w: 4, h: 11 })
    expect(new Set(CARD_SIZES.map(({ w, h }) => `${w}x${h}`)).size).toBe(CARD_SIZES.length)
  })
})
