/** A widget with a style takes only the sizes of it, whichever way it is resized (planning#1695). */

import type { SectionPos } from '@dominevo/types/client'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at, pos } from '../../__fixtures__/documents'
import type { GridSize } from '../../model/layout'
import { sectionBoxes } from '../geometry'
import { type Arrow, arrowEdit, editOf, type GridEdit, type GridLayout } from '../gestures'
import { sizeMarks } from '../SizeMarks'
import { drawCanvasAt1182, find, Host, mouse, spies } from './grid-host'

/** Twelve columns of 100 px, gap included; a section of six of them. */
const WIDTH = 1182
const ID = 'tile0101'
const size = (w: number, h: number): GridSize => ({ w, h })
const LIGHT = [size(1, 1), size(2, 1), size(4, 1), size(2, 2), size(2, 3), size(4, 2)]

const sectionsWith = (x: number, y: number, { w, h }: GridSize, columns = 6): SectionPos[] => [
  pos('kitchen1', 0, 0, columns, at(ID, x, y, w, h)),
]
const layoutOf = (
  sections: readonly SectionPos[],
  sizes: readonly GridSize[] | undefined = LIGHT,
): GridLayout => ({ breakpoint: 'desktop', sections, sizesOf: () => sizes })

function pulled(
  layout: GridLayout,
  corner: 'nw' | 'ne' | 'sw' | 'se',
  columns: number,
  rows: number,
): GridEdit | undefined {
  const from = { x: 60, y: 200 }
  const to = { x: from.x + columns * 97, y: from.y + rows * 104 }
  const grab = { target: 'widget', id: ID, corner } as const
  return editOf(layout, { grab, from, at: to, canvasWidth: WIDTH }, null)
}

describe('a corner', () => {
  it('snaps the width and the height together', () => {
    const layout = layoutOf(sectionsWith(0, 0, size(2, 1)))
    expect(pulled(layout, 'se', 0, 1.1)).toMatchObject({ rect: { x: 0, y: 0, w: 2, h: 2 } })
    expect(pulled(layout, 'se', 1.8, 1.9)).toMatchObject({ rect: { x: 0, y: 0, w: 4, h: 2 } })
    expect(pulled(layout, 'se', -0.8, 0)).toMatchObject({ rect: { x: 0, y: 0, w: 1, h: 1 } })
  })

  it.each([
    ['nw', -2, -1, { x: 0, y: 1, w: 4, h: 2 }],
    ['ne', 2, -1, { x: 2, y: 1, w: 4, h: 2 }],
    ['sw', -2, 1, { x: 0, y: 2, w: 4, h: 2 }],
    ['se', 2, 1, { x: 2, y: 2, w: 4, h: 2 }],
  ] as const)('%s: the opposite one stays', (corner, columns, rows, rect) => {
    const layout = layoutOf(sectionsWith(2, 2, size(2, 1)))
    expect(pulled(layout, corner, columns, rows)).toMatchObject({ rect })
  })

  it('goes no further than its section', () => {
    const layout = layoutOf(sectionsWith(3, 0, size(2, 1)))
    expect(pulled(layout, 'se', 5, 0)).toMatchObject({ rect: { x: 3, w: 2, h: 1 } })
  })

  it('leaves a size out of scale until another one is nearer', () => {
    const layout = layoutOf(sectionsWith(0, 0, size(3, 3)))
    expect(pulled(layout, 'se', 0.2, 0)).toMatchObject({ rect: { w: 3, h: 3 } })
    expect(pulled(layout, 'se', -0.8, 0)).toMatchObject({ rect: { w: 2, h: 3 } })
  })

  it('keeps the size while the sizes are not known, and is free without any', () => {
    const at21 = sectionsWith(0, 0, size(2, 1))
    expect(pulled(layoutOf(at21, []), 'se', 2, 2)).toMatchObject({ rect: { w: 2, h: 1 } })
    const free: GridLayout = { breakpoint: 'desktop', sections: at21, sizesOf: () => undefined }
    expect(pulled(free, 'se', 1, 2)).toMatchObject({ rect: { w: 3, h: 3 } })
  })
})

describe('Shift with an arrow', () => {
  const grab = { target: 'widget', id: ID } as const
  const pressed = (sections: SectionPos[], key: Arrow): GridEdit | undefined =>
    arrowEdit(layoutOf(sections), grab, key, true)

  it('goes to the next size there', () => {
    const from = sectionsWith(0, 0, size(2, 1))
    expect(pressed(from, 'ArrowRight')).toMatchObject({ rect: { x: 0, w: 4, h: 1 } })
    expect(pressed(from, 'ArrowDown')).toMatchObject({ rect: { w: 2, h: 2 } })
    expect(pressed(from, 'ArrowLeft')).toMatchObject({ rect: { w: 1, h: 1 } })
    expect(pressed(from, 'ArrowUp')).toBeUndefined()
  })

  it('grows to the left where there is no room on the right', () => {
    expect(pressed(sectionsWith(4, 0, size(2, 1)), 'ArrowRight')).toMatchObject({
      rect: { x: 2, w: 4, h: 1 },
    })
  })
})

describe('the marks of the sizes', () => {
  it('stand where the held corner would go, for the sizes with room', () => {
    const sections = sectionsWith(1, 0, size(2, 1), 4)
    const boxes = sectionBoxes(sections, 12, true)
    const words = (corner: 'se' | 'sw'): readonly string[] =>
      sizeMarks(sections, boxes, LIGHT, { id: ID, corner }).map(
        (one) => `${one.size.w}x${one.size.h}`,
      )
    expect(words('se')).toEqual(['1x1', '2x1', '2x2', '2x3'])
    const [one, two] = sizeMarks(sections, boxes, LIGHT, { id: ID, corner: 'se' })
    expect(one?.top).toBe(two?.top)
    expect(one && two && two.left.share > one.left.share).toBe(true)
  })
})

describe('on the canvas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    drawCanvasAt1182()
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })
  const sizesOf = (): readonly GridSize[] => [size(2, 1), size(3, 1), size(4, 1)]
  const hold = (dx: number): void => {
    fireEvent.pointerDown(find(`[data-widget-id="${ID}"] [data-corner="se"]`), {
      ...mouse,
      clientX: 300,
      clientY: 100,
    })
    fireEvent.pointerMove(window, { ...mouse, clientX: 300 + dx, clientY: 100 })
  }

  it('shows them only while a corner is held, and says which one it has', () => {
    render(<Host sizesOf={sizesOf} />)
    expect(screen.queryByRole('list', { name: 'The sizes it can have' })).toBeNull()
    hold(100)
    const marks = within(screen.getByRole('list', { name: 'The sizes it can have' }))
    expect(marks.getAllByRole('listitem')).toHaveLength(3)
    const now = marks.getByRole('listitem', { name: '4 wide, 1 high' })
    expect(now.getAttribute('aria-current')).toBe('true')
    fireEvent.pointerUp(window, { ...mouse, clientX: 400, clientY: 100 })
    expect(spies.onResizeWidget).toHaveBeenCalledWith(ID, { x: 0, y: 0, w: 4, h: 1 })
    expect(screen.queryByRole('list', { name: 'The sizes it can have' })).toBeNull()
  })

  it('draws the widget at the size it is being given', () => {
    const renderWidget = vi.fn((_id: string, _size?: GridSize) => null)
    render(<Host sizesOf={sizesOf} renderWidget={renderWidget} />)
    hold(100)
    expect(renderWidget).toHaveBeenCalledWith(ID, expect.objectContaining({ w: 4, h: 1 }))
  })

  it('shows none for a widget that is free to be any size', () => {
    render(<Host />)
    hold(100)
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('reads out the size an arrow gave', () => {
    render(<Host sizesOf={sizesOf} />)
    fireEvent.keyDown(find(`[data-widget-id="${ID}"]`), { key: 'ArrowLeft', shiftKey: true })
    expect(spies.onResizeWidget).toHaveBeenCalledWith(ID, { x: 0, y: 0, w: 2, h: 1 })
    expect(screen.getByRole('status').textContent).toBe('2 wide, 1 high')
  })
})
