/** How a gesture of the grid starts and ends: what it refuses, what cancels it, and the click after it. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawCanvasAt1182, find, finger, frame, Host, mouse, spies } from './grid-host'

const START = { clientX: 60, clientY: 80 }
const AWAY = { clientX: 60, clientY: 250 }
/** A click of a pointer; one of the keyboard has no count. */
const TAP = { detail: 1 }

/** Holds tile0101 over the other section: letting go there would move it. */
function dragAway(pointer: typeof mouse = mouse): void {
  fireEvent.pointerDown(frame('tile0101'), { ...pointer, ...START })
  if (pointer.pointerType === 'touch') act(() => vi.advanceTimersByTime(400))
  fireEvent.pointerMove(window, { ...pointer, ...AWAY })
}

const isDragging = (): boolean => find('[data-grid-canvas]').className.includes('cursor-grabbing')

beforeEach(() => {
  vi.useFakeTimers()
  drawCanvasAt1182()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const spy of Object.values(spies)) spy.mockClear()
})

describe('the start of a grid gesture', () => {
  it.each([
    ['another button', { button: 2, buttons: 2 }],
    ['a second finger', { isPrimary: false }],
    ['Ctrl held, which opens the menu of the system', { ctrlKey: true }],
  ])('refuses %s', (_, init) => {
    render(<Host />)
    fireEvent.pointerDown(frame('tile0101'), { ...mouse, ...START, ...init })
    fireEvent.pointerMove(window, { ...mouse, ...AWAY })
    expect(isDragging()).toBe(false)
    fireEvent.pointerUp(window, mouse)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('lets the document see the press, so an open popover closes', () => {
    const onDocument = vi.fn()
    document.addEventListener('pointerdown', onDocument)
    render(<Host />)
    fireEvent.pointerDown(frame('tile0101'), { ...mouse, ...START })
    fireEvent.pointerUp(window, mouse)
    fireEvent.pointerDown(find('[data-corner="se"]'), { ...mouse, ...START })
    document.removeEventListener('pointerdown', onDocument)
    expect(onDocument).toHaveBeenCalledTimes(2)
  })
})

describe('the end of a grid gesture', () => {
  it('is the release of the pointer that started it', () => {
    render(<Host />)
    dragAway()
    fireEvent.pointerUp(window, { ...mouse, pointerId: 2 })
    expect(isDragging()).toBe(true)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
    fireEvent.pointerUp(window, mouse)
    expect(isDragging()).toBe(false)
    expect(spies.onMoveWidget).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the system takes the pointer', () => fireEvent.pointerCancel(window, mouse)],
    ['Escape is pressed', () => fireEvent.keyDown(window, { key: 'Escape' })],
    [
      'the mouse comes back with no button down',
      () => fireEvent.pointerMove(window, { ...mouse, ...AWAY, buttons: 0 }),
    ],
    ['the window loses the focus', () => fireEvent.blur(window)],
  ])('changes nothing when %s', (_, interrupt) => {
    render(<Host />)
    dragAway()
    expect(isDragging()).toBe(true)
    interrupt()
    expect(isDragging()).toBe(false)
    fireEvent.pointerUp(window, mouse)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('changes nothing when the editor is left or the page changes width', () => {
    const { rerender } = render(<Host />)
    dragAway()
    rerender(<Host editing={false} />)
    expect(isDragging()).toBe(false)
    fireEvent.pointerUp(window, mouse)

    rerender(<Host />)
    dragAway()
    expect(isDragging()).toBe(true)
    rerender(<Host breakpoint="phone" />)
    expect(isDragging()).toBe(false)
    fireEvent.pointerUp(window, mouse)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
  })

  it('leaves nothing behind when the canvas goes away', () => {
    const { unmount } = render(<Host />)
    dragAway()
    unmount()
    fireEvent.pointerUp(window, mouse)
    expect(spies.onMoveWidget).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the click after a grid gesture', () => {
  it('is swallowed: a drag does not press what it was held by', () => {
    render(<Host />)
    dragAway()
    fireEvent.pointerUp(window, mouse)
    fireEvent.click(screen.getByText('tile0101 0'), TAP)
    expect(screen.getByText('tile0101 0')).toBeTruthy()
    expect(spies.onSelect).not.toHaveBeenCalled()
  })

  it('is swallowed too when Escape ended the drag long before the release', () => {
    render(<Host />)
    dragAway()
    fireEvent.keyDown(window, { key: 'Escape' })
    act(() => vi.advanceTimersByTime(1000))
    fireEvent.pointerUp(window, mouse)
    fireEvent.click(frame('tile0101'), TAP)
    expect(spies.onSelect).not.toHaveBeenCalled()
  })

  it('is not waited for: a later tap on the background deselects', () => {
    render(<Host />)
    dragAway(finger)
    fireEvent.pointerUp(window, finger)
    act(() => vi.advanceTimersByTime(60))
    fireEvent.click(find('[data-grid-canvas]'), TAP)
    expect(spies.onSelect.mock.calls).toEqual([[null]])
  })

  it('is not taken from a new press that follows at once', () => {
    render(<Host />)
    dragAway(finger)
    fireEvent.pointerUp(window, finger)
    fireEvent.pointerDown(find('[data-grid-canvas]'), finger)
    fireEvent.click(find('[data-grid-canvas]'), TAP)
    expect(spies.onSelect.mock.calls).toEqual([[null]])
  })

  it('is not waited for once the editor is left: a tap reaches the widget', () => {
    const { rerender } = render(<Host />)
    dragAway(finger)
    fireEvent.pointerUp(window, finger)
    rerender(<Host editing={false} />)
    fireEvent.click(screen.getByText('tile0102 0'), TAP)
    expect(screen.getByText('tile0102 1')).toBeTruthy()
  })
})
