import type { GridItem, SectionPos } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { canvasHeight, sectionBoxes, toPxRect, widgetBox, widgetCells } from '../geometry'
import {
  arrowEdit,
  editOf,
  type GridEdit,
  type GridLayout,
  pullCorner,
  samePlaces,
} from '../gestures'

/** Twelve columns of 100 px, gap included. */
const WIDTH = 1182

const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

const section = (id: string, y: number, widgets: GridItem[]): SectionPos => ({
  id,
  x: 0,
  y,
  w: 6,
  widgets,
})

const layout: GridLayout = {
  breakpoint: 'desktop',
  sections: [
    section('kitchen1', 0, [at('tile0101', 0, 0, 3, 1), at('tile0102', 0, 1, 6, 1)]),
    section('hallway3', 2, [at('tile0103', 0, 0, 3, 1)]),
  ],
}

const boxes = sectionBoxes(layout.sections, 12, true)

function boxOf(id: string) {
  const box = boxes.get(id)
  if (!box) throw new Error(`no section ${id}`)
  return box
}

const kitchen = boxOf('kitchen1')
const hall = boxOf('hallway3')

/** Holds tile0101 a little under its top left corner and moves it by `dy`. */
function moveDown(dy: number, before: GridEdit | null = null): GridEdit | undefined {
  const from = { x: 60, y: kitchen.content.top + 30 }
  const pull = {
    grab: { target: 'widget', id: 'tile0101' },
    from,
    at: { x: from.x, y: from.y + dy },
    canvasWidth: WIDTH,
  } as const
  return editOf(layout, pull, before)
}

describe('sectionBoxes', () => {
  it('starts a section under the lowest one above it, whatever its rows say', () => {
    expect(hall.top).toBe(kitchen.top + kitchen.height + 18)
    expect(canvasHeight(boxes)).toBe(hall.top + hall.height)
  })

  it('leaves no room for an outline when nothing is edited', () => {
    const view = sectionBoxes(layout.sections, 12, false).get('kitchen1')
    expect(view?.content.left).toEqual(view?.left)
    expect(view?.height).toBe(kitchen.height - 14)
  })
})

describe('widgetCells', () => {
  it('reads back the cells a widget was drawn in', () => {
    const drawn = toPxRect(widgetBox(kitchen, { x: 2, y: 1, w: 3, h: 2 }, 6), WIDTH)
    const cells = widgetCells(kitchen, drawn, 6, WIDTH)
    expect(cells.x).toBeCloseTo(2)
    expect(cells.y).toBeCloseTo(1)
    expect(cells.w).toBeCloseTo(3)
    expect(cells.h).toBeCloseTo(2)
  })
})

describe('dragging a widget', () => {
  const toHall = hall.content.top - kitchen.content.top

  it('asks for the cells under it in its own section', () => {
    expect(moveDown(104)).toMatchObject({ sectionId: 'kitchen1', rect: { x: 0, y: 1, w: 3, h: 1 } })
  })

  it('reaches the next section although its own grew a row on the way', () => {
    const onTheWay = moveDown(170)
    expect(onTheWay).toMatchObject({ sectionId: 'kitchen1', rect: { y: 2 } })
    expect(moveDown(200, onTheWay ?? null)).toMatchObject({ sectionId: 'hallway3' })
  })

  it('reaches it in one jump, where it was seen', () => {
    expect(moveDown(toHall)).toMatchObject({ sectionId: 'hallway3' })
  })

  it('does not flip between two sections while the pointer rests', () => {
    for (let dy = 0; dy <= toHall + 200; dy += 5) {
      const first = moveDown(dy) ?? null
      expect(moveDown(dy, first)).toEqual(first)
    }
  })

  it('stays in the last section it was over when the pointer is over none', () => {
    const inHall = moveDown(toHall) ?? null
    expect(moveDown(toHall + 2000, inHall)).toMatchObject({ sectionId: 'hallway3' })
  })
})

describe('pullCorner', () => {
  const rect = { left: 100, top: 100, width: 200, height: 100 }

  it.each([
    ['nw', { left: 110, top: 120, width: 190, height: 80 }],
    ['ne', { left: 100, top: 120, width: 210, height: 80 }],
    ['sw', { left: 110, top: 100, width: 190, height: 120 }],
    ['se', { left: 100, top: 100, width: 210, height: 120 }],
  ] as const)('%s moves its two edges and no other', (corner, want) => {
    expect(pullCorner(rect, corner, 10, 20)).toEqual(want)
  })

  it('never turns a widget inside out', () => {
    expect(pullCorner(rect, 'nw', 900, 900)).toEqual({ left: 260, top: 160, width: 40, height: 40 })
  })
})

describe('arrowEdit', () => {
  const tile = (id: string) => ({ target: 'widget', id }) as const

  it('moves past the item in the way, and on to the next section after the last row', () => {
    expect(arrowEdit(layout, tile('tile0101'), 'ArrowDown', false)).toMatchObject({
      sectionId: 'kitchen1',
      rect: { y: 1 },
    })
    expect(arrowEdit(layout, tile('tile0102'), 'ArrowDown', false)).toMatchObject({
      sectionId: 'hallway3',
    })
    expect(arrowEdit(layout, tile('tile0103'), 'ArrowUp', false)).toMatchObject({
      sectionId: 'kitchen1',
      rect: { y: 2 },
    })
  })

  it('resizes with the bottom right corner', () => {
    expect(arrowEdit(layout, tile('tile0101'), 'ArrowRight', true)).toEqual({
      kind: 'resize-widget',
      id: 'tile0101',
      rect: { x: 0, y: 0, w: 4, h: 1 },
    })
  })

  it('asks for nothing where nothing would change', () => {
    expect(arrowEdit(layout, tile('tile0101'), 'ArrowUp', false)).toBeUndefined()
    expect(arrowEdit(layout, tile('tile0101'), 'ArrowUp', true)).toBeUndefined()
  })
})

describe('samePlaces', () => {
  it('ignores the order of the lists, not a place', () => {
    const [first, second] = layout.sections
    if (!first || !second) throw new Error('two sections')
    expect(samePlaces(layout.sections, [second, first])).toBe(true)
    expect(samePlaces(layout.sections, [first, { ...second, x: 6 }])).toBe(false)
  })
})

describe('a widget that accepts some widths only', () => {
  const limited = (min: number, max: number, over: Partial<GridLayout> = {}): GridLayout => ({
    ...layout,
    ...over,
    widthsOf: (id) => (id === 'tile0101' ? { min, max } : undefined),
  })
  /** Pulls a corner of tile0101, three columns wide, by whole columns. */
  const pulled = (
    on: GridLayout,
    corner: 'se' | 'sw',
    columns: number,
    rows = 0,
    id = 'tile0101',
  ): GridEdit | undefined => {
    const from = { x: 60, y: kitchen.content.top + 30 }
    const to = { x: from.x + columns * 97, y: from.y + rows * 106 }
    const grab = { target: 'widget', id, corner } as const
    return editOf(on, { grab, from, at: to, canvasWidth: WIDTH }, null)
  }

  it('stops at the narrowest and at the widest', () => {
    expect(pulled(limited(2, 4), 'se', -2)).toMatchObject({ rect: { x: 0, w: 2 } })
    expect(pulled(limited(2, 4), 'se', 3)).toMatchObject({ rect: { x: 0, w: 4 } })
  })

  it('keeps its right side when it is pulled from the left', () => {
    expect(pulled(limited(2, 4), 'sw', 2)).toMatchObject({ rect: { x: 1, w: 2 } })
  })

  it('is as tall as the person wants', () => {
    expect(pulled(limited(3, 3), 'se', 0, 4)).toMatchObject({ rect: { w: 3, h: 5 } })
  })

  it('keeps a width it was left at, and goes no further out', () => {
    expect(pulled(limited(4, 6), 'se', 0, 1)).toMatchObject({ rect: { w: 3, h: 2 } })
    expect(pulled(limited(4, 6), 'se', -1)).toMatchObject({ rect: { w: 3 } })
  })

  it('leaves the others free', () => {
    expect(pulled(limited(3, 3), 'se', -3, 0, 'tile0102')).toMatchObject({ rect: { w: 3 } })
  })

  it('stops the arrow keys too', () => {
    const grab = { target: 'widget', id: 'tile0101' } as const
    expect(arrowEdit(limited(3, 4), grab, 'ArrowLeft', true)).toBeUndefined()
    expect(arrowEdit(limited(2, 3), grab, 'ArrowRight', true)).toBeUndefined()
    expect(arrowEdit(limited(2, 4), grab, 'ArrowRight', true)).toMatchObject({ rect: { w: 4 } })
  })
})
