/**
 * What jsdom can tell: which callback a gesture ends in, and that a widget stays the same element.
 * Layout, scrolling and touch are proven in a browser by `scripts/ui/shots/grid-canvas-check.ts`.
 */
import type { DashboardPage, GridItem, SectionPos } from '@dominevo/types/client'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { layoutFor } from '../../model/derive'
import { moveWidget } from '../../model/edit-layout'
import { GridCanvas, type GridCanvasProps } from '../GridCanvas'

const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

const SECTIONS: SectionPos[] = [
  { id: 'kitchen1', x: 0, y: 0, w: 6, widgets: [at('tile0101', 0, 0, 3, 1), at('tile0102', 3, 0, 3, 1)] },
  { id: 'hallway3', x: 0, y: 1, w: 6, widgets: [at('tile0103', 0, 0, 3, 1)] },
]

const PAGE: DashboardPage = {
  id: 'pagehome',
  title: 'Home',
  sections: SECTIONS.map(({ id, widgets }) => ({
    id,
    title: id,
    widgets: widgets.map((item) => ({
      id: item.id,
      source: 'core',
      widgetId: 'device-tile',
      devices: [101],
      config: {},
    })),
  })),
  layouts: { desktop: { sections: SECTIONS } },
}

function Counter({ id }: { readonly id: string }): ReactElement {
  const [taps, setTaps] = useState(0)
  return (
    <button type="button" onClick={() => setTaps(taps + 1)}>
      {id} {taps}
    </button>
  )
}

const spies = {
  onSelect: vi.fn(),
  onMoveWidget: vi.fn(),
  onResizeWidget: vi.fn(),
  onMoveSection: vi.fn(),
  onResizeSection: vi.fn(),
}

function Host(props: Partial<GridCanvasProps>): ReactElement {
  const [page, setPage] = useState(PAGE)
  return (
    <GridCanvas
      sections={layoutFor(page, 'desktop').layout.sections}
      breakpoint="desktop"
      editing
      selectedId="tile0101"
      {...spies}
      onMoveWidget={(id, sectionId, rect) => {
        spies.onMoveWidget(id, sectionId, rect)
        setPage(moveWidget(page, 'desktop', id, sectionId, rect))
      }}
      renderWidget={(id) => <Counter id={id} />}
      renderSectionHeader={(id) => <span>{id}</span>}
      {...props}
    />
  )
}

function frame(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-widget-id="${id}"]`)
  if (!found) throw new Error(`${id} is not drawn`)
  return found
}

const mouse = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 }
const finger = { ...mouse, pointerType: 'touch' }

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1182, 400))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const spy of Object.values(spies)) spy.mockClear()
})

describe('GridCanvas', () => {
  it('reports a drag to another section once, and keeps the element and its state', () => {
    render(<Host />)
    fireEvent.click(screen.getByText('tile0101 0'))
    const before = frame('tile0101')

    fireEvent.pointerDown(before, { ...mouse, clientX: 60, clientY: 80 })
    fireEvent.pointerMove(window, { ...mouse, clientX: 60, clientY: 100 })
    fireEvent.pointerMove(window, { ...mouse, clientX: 60, clientY: 250 })
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
    fireEvent.pointerUp(window, mouse)

    expect(spies.onMoveWidget).toHaveBeenCalledTimes(1)
    expect(spies.onMoveWidget.mock.calls[0]?.slice(0, 2)).toEqual(['tile0101', 'hallway3'])
    expect(frame('tile0101')).toBe(before)
    expect(screen.getByText('tile0101 1')).toBeTruthy()
  })

  it('reports nothing for a drag that ends where it began, nor for one cancelled with Escape', () => {
    render(<Host />)
    const start = { ...mouse, clientX: 60, clientY: 80 }
    const away = { ...mouse, clientX: 60, clientY: 250 }

    fireEvent.pointerDown(frame('tile0101'), start)
    fireEvent.pointerMove(window, away)
    fireEvent.pointerMove(window, start)
    fireEvent.pointerUp(window, mouse)

    fireEvent.pointerDown(frame('tile0101'), start)
    fireEvent.pointerMove(window, away)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(window, mouse)

    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('lets a finger scroll, and drags only after a long press', () => {
    vi.useFakeTimers()
    render(<Host />)
    const start = { ...finger, clientX: 60, clientY: 80 }
    const away = { ...finger, clientX: 60, clientY: 250 }

    fireEvent.pointerDown(frame('tile0101'), start)
    fireEvent.pointerMove(window, away)
    act(() => vi.advanceTimersByTime(1000))
    fireEvent.pointerUp(window, finger)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()

    fireEvent.pointerDown(frame('tile0101'), start)
    act(() => vi.advanceTimersByTime(400))
    fireEvent.pointerMove(window, away)
    fireEvent.pointerUp(window, finger)
    expect(spies.onMoveWidget).toHaveBeenCalledTimes(1)
  })

  it('moves the selected widget with the arrows and resizes it with Shift', () => {
    render(<Host />)
    fireEvent.keyDown(frame('tile0101'), { key: 'ArrowRight', shiftKey: true })
    expect(spies.onResizeWidget).toHaveBeenCalledWith('tile0101', { x: 0, y: 0, w: 4, h: 1 })
    fireEvent.keyDown(frame('tile0101'), { key: 'ArrowDown' })
    expect(spies.onMoveWidget).toHaveBeenCalledTimes(1)
    // Not selected: the arrows are left to the page.
    fireEvent.keyDown(frame('tile0102'), { key: 'ArrowDown' })
    expect(spies.onMoveWidget).toHaveBeenCalledTimes(1)
  })

  it('selects a widget, and nothing when the background is pressed', () => {
    const { container } = render(<Host />)
    fireEvent.click(frame('tile0102'))
    expect(spies.onSelect).toHaveBeenLastCalledWith('tile0102')
    const canvas = container.querySelector('[data-grid-canvas]')
    if (!canvas) throw new Error('no canvas')
    fireEvent.click(canvas)
    expect(spies.onSelect).toHaveBeenLastCalledWith(null)
  })

  it('has nothing to hold when it is only shown', () => {
    const { container } = render(<Host editing={false} />)
    expect(container.querySelectorAll('[data-corner],[tabindex]')).toHaveLength(0)
    fireEvent.pointerDown(frame('tile0101'), { ...mouse, clientX: 60, clientY: 80 })
    fireEvent.pointerMove(window, { ...mouse, clientX: 60, clientY: 250 })
    fireEvent.pointerUp(window, mouse)
    fireEvent.click(frame('tile0101'))
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
    expect(spies.onSelect).not.toHaveBeenCalled()
  })
})
