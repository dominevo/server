/** Where the grid puts a page, at the sizes of text a phone offers. */
import type { PageLayout } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { at, pos } from '../../dashboards/__fixtures__/documents'
import { type Placed, placePage } from '../page/place'
import { rowHeight } from '../tiles/grid'

const LAYOUT: PageLayout = {
  sections: [
    pos('section1', 0, 0, 4, at('widget01', 0, 0, 2, 2), at('widget02', 2, 0, 2, 1)),
    pos('section2', 0, 1, 4, at('widget03', 0, 0, 4, 1)),
  ],
}

const placed = (fontScale: number, titled = true): Placed =>
  placePage(LAYOUT, { columns: 4, width: 366, fontScale, titled: () => titled })

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const boxes = (page: Placed): Box[] =>
  page.sections.flatMap((section) =>
    section.widgets.map((one) => ({
      left: section.left + one.left,
      top: section.top + one.top,
      width: one.width,
      height: one.height,
    })),
  )

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height

describe('where a page is put', () => {
  it.each([1, 1.5, 2, 3])('puts nothing over anything else, at text %s times as large', (scale) => {
    const all = boxes(placed(scale))
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) expect(overlap(a, b)).toBe(false)
    }
    for (const one of all) expect(one.left + one.width).toBeLessThanOrEqual(366.001)
  })

  it('grows the rows and the titles with the text, up to twice', () => {
    const plain = placed(1)
    const large = placed(2)
    expect(large.sections[0]?.widgets[1]?.height).toBe(rowHeight(2))
    expect(large.sections[0]?.titleHeight).toBe(2 * (plain.sections[0]?.titleHeight ?? 0))
    expect(placed(3).height).toBe(large.height)
    expect(large.height).toBeGreaterThan(plain.height)
  })

  it('takes no room for a title there is not', () => {
    expect(placed(1, false).sections[0]?.titleHeight).toBe(0)
  })

  it('has no height when there is nothing to put', () => {
    const nothing = placePage(
      { sections: [] },
      { columns: 4, width: 366, fontScale: 1, titled: () => true },
    )
    expect(nothing).toEqual({ height: 0, sections: [] })
  })
})
