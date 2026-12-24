/**
 * What jsdom can tell: which callback a gesture ends in, and that a widget stays the same element.
 * How a gesture ends is in `GridCanvas.pointer.spec.tsx`. Layout, scrolling and touch are proven in
 * a browser by `npm run ui:shots:grid`.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawCanvasAt1182, find, finger, frame, Host, mouse, spies } from './grid-host'

beforeEach(drawCanvasAt1182)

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

  it('reports nothing for a drag that ends where it began', () => {
    render(<Host />)
    const start = { ...mouse, clientX: 60, clientY: 80 }
    fireEvent.pointerDown(frame('tile0101'), start)
    fireEvent.pointerMove(window, { ...mouse, clientX: 60, clientY: 250 })
    fireEvent.pointerMove(window, start)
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

  it('selects the widget a finger held without moving', () => {
    vi.useFakeTimers()
    render(<Host />)
    fireEvent.pointerDown(frame('tile0102'), { ...finger, clientX: 400, clientY: 80 })
    act(() => vi.advanceTimersByTime(400))
    fireEvent.pointerUp(window, finger)
    expect(spies.onSelect.mock.calls).toEqual([['tile0102']])
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('resizes a widget by its corner, without moving it', () => {
    render(<Host />)
    fireEvent.pointerDown(find('[data-widget-id="tile0101"] [data-corner="se"]'), {
      ...mouse,
      clientX: 290,
      clientY: 100,
    })
    fireEvent.pointerMove(window, { ...mouse, clientX: 390, clientY: 100 })
    fireEvent.pointerUp(window, mouse)
    expect(spies.onResizeWidget.mock.calls).toEqual([['tile0101', { x: 0, y: 0, w: 4, h: 1 }]])
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('moves a section by its header and resizes it by its corner', () => {
    render(<Host />)
    fireEvent.pointerDown(screen.getByText('hallway3'), { ...mouse, clientX: 60, clientY: 180 })
    fireEvent.pointerMove(window, { ...mouse, clientX: 660, clientY: 20 })
    fireEvent.pointerUp(window, mouse)
    expect(spies.onMoveSection).toHaveBeenCalledTimes(1)
    expect(spies.onMoveSection).toHaveBeenCalledWith(
      'hallway3',
      expect.objectContaining({ x: 6, y: 0, w: 6 }),
    )

    fireEvent.pointerDown(find('[data-section-box="kitchen1"] [data-corner="se"]'), {
      ...mouse,
      clientX: 590,
      clientY: 150,
    })
    fireEvent.pointerMove(window, { ...mouse, clientX: 790, clientY: 150 })
    fireEvent.pointerUp(window, mouse)
    expect(spies.onResizeSection).toHaveBeenCalledTimes(1)
    expect(spies.onResizeSection).toHaveBeenCalledWith(
      'kitchen1',
      expect.objectContaining({ x: 0, w: 8 }),
    )
    expect(spies.onMoveSection).toHaveBeenCalledTimes(1)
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

  it('moves a section with the arrows on its handle and changes its width with Shift', () => {
    render(<Host />)
    const handle = screen.getByRole('button', { name: 'Move the section Kitchen' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(spies.onMoveSection).toHaveBeenCalledTimes(1)
    expect(spies.onMoveSection.mock.calls[0]?.[0]).toBe('kitchen1')
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
    expect(spies.onResizeSection).toHaveBeenCalledTimes(1)
    expect(spies.onResizeSection).toHaveBeenCalledWith(
      'kitchen1',
      expect.objectContaining({ x: 0, w: 7 }),
    )
  })

  it('selects a widget, and nothing when the background is pressed', () => {
    render(<Host />)
    fireEvent.click(frame('tile0102'))
    expect(spies.onSelect.mock.calls).toEqual([['tile0102']])
    fireEvent.click(find('[data-grid-canvas]'))
    expect(spies.onSelect).toHaveBeenLastCalledWith(null)
  })

  it.each(['Enter', ' '])('selects the focused widget with the key "%s"', (key) => {
    render(<Host />)
    fireEvent.keyDown(frame('tile0102'), { key })
    expect(spies.onSelect.mock.calls).toEqual([['tile0102']])
    // On a button of the widget the key is the button's.
    fireEvent.keyDown(screen.getByText('tile0102 0'), { key })
    expect(spies.onSelect).toHaveBeenCalledTimes(1)
  })

  it('names every widget, and a section by its title or else its number', () => {
    render(<Host />)
    expect(screen.getByRole('group', { name: 'Name of tile0101' })).toBe(frame('tile0101'))
    expect(screen.getByRole('group', { name: 'Name of tile0103' })).toBe(frame('tile0103'))
    expect(screen.getByRole('button', { name: 'Move the section Kitchen' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Move section 2' })).toBeTruthy()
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
