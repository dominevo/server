import { describe, expect, it } from 'vitest'
import { listed } from '../../__fixtures__/addon-widgets'
import { addonDefaultSize, addonWidths } from '../addon-widths'

describe('the size of a widget of an addon', () => {
  it.each([
    ['xs', 2],
    ['sm', 4],
    ['md', 6],
    ['lg', 8],
    ['xl', 12],
  ] as const)('%s is %i columns, and as many rows as it asks for', (defaultSize, w) => {
    const entry = listed({ defaultSize, defaultColumns: 1, defaultRows: 3 })
    expect(addonDefaultSize(entry)).toEqual({ w, h: 3 })
  })

  it('goes from the smallest to the largest it accepts, in whatever order they are listed', () => {
    expect(addonWidths(listed({ allowedSizes: ['lg', 'sm', 'md'] }))).toEqual({ min: 4, max: 8 })
  })

  it('always accepts the size it starts at', () => {
    expect(addonWidths(listed({ defaultSize: 'xl', allowedSizes: ['md'] }))).toEqual({
      min: 6,
      max: 12,
    })
    expect(addonWidths(listed({ defaultSize: 'sm', allowedSizes: [] }))).toEqual({ min: 4, max: 4 })
  })
})
