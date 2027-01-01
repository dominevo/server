/** What a finger did to a tile, as an edit of the draft: whole cells, and only sizes the widget may have. */
import type { PageLayout } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { type Arranged, canStretch, dropEdit, stepEdit, stretchEdit } from '../edit/arrange'
import { cellSteps, placePage, type Screen } from '../page/place'

const LAYOUT: PageLayout = {
  sections: [
    {
      id: 'sectone1',
      x: 0,
      y: 0,
      w: 4,
      widgets: [
        { id: 'a', x: 0, y: 0, w: 2, h: 1 },
        { id: 'b', x: 2, y: 0, w: 2, h: 1 },
      ],
    },
    { id: 'secttwo2', x: 0, y: 1, w: 4, widgets: [{ id: 'c', x: 0, y: 0, w: 4, h: 2 }] },
  ],
}
const SCREEN: Screen = { columns: 4, width: 370, fontScale: 1, titled: () => false }
const steps = cellSteps(SCREEN)
const ARRANGED: Arranged = {
  breakpoint: 'phone',
  layout: LAYOUT,
  placed: placePage(LAYOUT, SCREEN),
  steps,
}
const any = (): undefined => undefined
const only =
  (...sizes: readonly (readonly [number, number])[]) =>
  () =>
    sizes.map(([w, h]) => ({ w, h }))

describe('a tile let go', () => {
  it('lands on the nearest whole cell, and nowhere when that is its own', () => {
    expect(dropEdit(ARRANGED, 'a', { dx: steps.step * 0.4, dy: 0 })).toBeNull()
    expect(dropEdit(ARRANGED, 'a', { dx: steps.step * 1.6, dy: steps.row * 0.3 })).toEqual({
      type: 'move',
      breakpoint: 'phone',
      target: { kind: 'widget', id: 'a', sectionId: 'sectone1' },
      to: { x: 2, y: 0 },
    })
  })

  it('never leaves the columns of its section', () => {
    const edit = dropEdit(ARRANGED, 'b', { dx: steps.step * 3, dy: 0 })
    expect(edit).toBeNull()
    expect(dropEdit(ARRANGED, 'b', { dx: -steps.step * 9, dy: 0 })).toMatchObject({ to: { x: 0, y: 0 } })
  })

  it('goes to the section it was let go over', () => {
    const second = ARRANGED.placed.sections[1]
    const edit = dropEdit(ARRANGED, 'a', { dx: 0, dy: (second?.top ?? 0) + steps.row })
    expect(edit).toMatchObject({ target: { sectionId: 'secttwo2' }, to: { x: 0, y: 1 } })
  })

  it('is nothing for a tile that is not on the page', () => {
    expect(dropEdit(ARRANGED, 'gone', { dx: 50, dy: 50 })).toBeNull()
  })
})

describe('a corner let go', () => {
  it('takes only a size the widget may have: the nearest, its own included', () => {
    const sizes = only([1, 1], [2, 1], [2, 2], [4, 2])
    // A small pull stays at the size it has.
    expect(stretchEdit(ARRANGED, 'a', { dx: 10, dy: 10 }, sizes)).toBeNull()
    expect(stretchEdit(ARRANGED, 'a', { dx: 0, dy: steps.row * 0.8 }, sizes)).toMatchObject({
      type: 'resize',
      rect: { x: 0, y: 0, w: 2, h: 2 },
    })
    // Three wide is not a size of this widget: two or four, whichever is nearer.
    expect(stretchEdit(ARRANGED, 'a', { dx: steps.step * 0.9, dy: 0 }, sizes)).toBeNull()
    expect(stretchEdit(ARRANGED, 'a', { dx: steps.step * 1.8, dy: steps.row }, sizes)).toMatchObject({
      rect: { w: 4, h: 2 },
    })
  })

  it('never grows past the columns left of its own corner', () => {
    const sizes = only([2, 1], [4, 1])
    expect(stretchEdit(ARRANGED, 'b', { dx: steps.step * 2, dy: 0 }, sizes)).toBeNull()
    expect(stretchEdit(ARRANGED, 'b', { dx: steps.step * 5, dy: 0 }, any)).toBeNull()
    expect(canStretch(ARRANGED, 'b', sizes)).toBe(false)
    expect(canStretch(ARRANGED, 'a', sizes)).toBe(true)
    expect(canStretch(ARRANGED, 'a', only([2, 1]))).toBe(false)
    expect(canStretch(ARRANGED, 'a', only())).toBe(false)
  })

  it('takes whole cells, one at least, for a widget of any size', () => {
    expect(stretchEdit(ARRANGED, 'a', { dx: -steps.step * 5, dy: steps.row * 1.4 }, any)).toMatchObject({
      rect: { x: 0, y: 0, w: 1, h: 2 },
    })
  })
})

describe('one step without a drag', () => {
  it('moves a cell, and not off the section', () => {
    expect(stepEdit(ARRANGED, 'a', { kind: 'move', dx: 1, dy: 0 }, any)).toMatchObject({ to: { x: 1, y: 0 } })
    expect(stepEdit(ARRANGED, 'a', { kind: 'move', dx: -1, dy: 0 }, any)).toBeNull()
    expect(stepEdit(ARRANGED, 'b', { kind: 'move', dx: 1, dy: 0 }, any)).toBeNull()
    expect(stepEdit(ARRANGED, 'a', { kind: 'move', dx: 0, dy: -1 }, any)).toBeNull()
  })

  it('goes to the next size the widget may have on that side', () => {
    const sizes = only([1, 1], [2, 1], [2, 2], [4, 2])
    expect(stepEdit(ARRANGED, 'a', { kind: 'resize', dx: 0, dy: 1 }, sizes)).toMatchObject({ rect: { w: 2, h: 2 } })
    expect(stepEdit(ARRANGED, 'a', { kind: 'resize', dx: -1, dy: 0 }, sizes)).toMatchObject({ rect: { w: 1, h: 1 } })
    expect(stepEdit(ARRANGED, 'a', { kind: 'resize', dx: 0, dy: -1 }, sizes)).toBeNull()
    expect(stepEdit(ARRANGED, 'a', { kind: 'resize', dx: 0, dy: -1 }, any)).toBeNull()
    expect(stepEdit(ARRANGED, 'a', { kind: 'resize', dx: 1, dy: 0 }, any)).toMatchObject({ rect: { w: 3, h: 1 } })
  })
})
