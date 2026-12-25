/** Which section a person is looking at. */
import { describe, expect, it } from 'vitest'
import { at, pos } from '../../__fixtures__/documents'
import { sectionBoxes, sectionNearest } from '../geometry'

const sections = [
  pos('living', 0, 0, 6, at('one', 0, 0, 2, 6)),
  pos('kitchen', 6, 0, 6, at('two', 0, 0, 2, 2)),
  pos('garden', 0, 6, 12, at('three', 0, 0, 2, 6)),
]
const boxes = sectionBoxes(sections, 12, true)
const nearest = (y: number): string | null => sectionNearest(boxes, sections, y)
const topOf = (id: string): number => boxes.get(id)?.top ?? Number.NaN

describe('sectionNearest', () => {
  it('is the one at that height, the first of those side by side', () => {
    expect(nearest(50)).toBe('living')
    expect(nearest(topOf('garden') + 100)).toBe('garden')
  })

  it('is the closest one above or below the page, and none on an empty page', () => {
    expect(nearest(-500)).toBe('living')
    expect(nearest(9_000)).toBe('garden')
    expect(sectionNearest(new Map(), [], 50)).toBeNull()
  })
})
