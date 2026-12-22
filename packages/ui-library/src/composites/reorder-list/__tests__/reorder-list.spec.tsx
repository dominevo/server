// @vitest-environment jsdom
/**
 * The reorder gesture (planning#1461): a handle per row, by pointer and by keyboard, announced.
 *
 * Disarm: make `onKeyDown` drop the Escape branch and the cancel case fails; let a pointer drop
 * call `onReorder` with the unmoved list and the pointer case fails.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { moveItem, reorderSubset, rowIndexAt } from '../move'
import { ReorderHandle } from '../ReorderHandle'
import { useReorderList } from '../use-reorder-list'

const NAMES: Readonly<Record<string, string>> = { a: 'Alpha', b: 'Bravo', c: 'Charlie' }

function Harness({
  initial = ['a', 'b', 'c'],
  spy,
  disabled = false,
}: {
  initial?: readonly string[]
  spy?: (next: readonly string[]) => void
  disabled?: boolean
}) {
  const [ids, setIds] = useState(initial)
  const list = useReorderList({
    ids,
    disabled,
    onReorder: (next) => {
      spy?.(next)
      setIds(next)
    },
  })
  return (
    <div>
      <table>
        <tbody>
          {ids.map((id) => (
            <tr key={id} data-testid={`row-${id}`} className={list.rowClassName(id)}>
              <td>
                <ReorderHandle list={list} id={id} name={NAMES[id] ?? id} />
                {NAMES[id]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.liveRegion}
    </div>
  )
}

const order = (): string[] => screen.getAllByRole('row').map((r) => r.textContent ?? '')

/** jsdom has no layout: each row is 10 px tall, in the order the DOM holds them. */
function layOutRows(): void {
  screen.getAllByRole('row').forEach((row, i) => {
    row.getBoundingClientRect = () =>
      ({ top: i * 10, bottom: i * 10 + 10, left: 0, right: 100, width: 100, height: 10 }) as DOMRect
  })
}

describe('moveItem / rowIndexAt', () => {
  it('moves one item and clamps; the input is untouched', () => {
    const input = ['a', 'b', 'c']
    expect(moveItem(input, 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(input, 2, -5)).toEqual(['c', 'a', 'b'])
    expect(moveItem(input, 1, 1)).toBe(input)
    expect(input).toEqual(['a', 'b', 'c'])
  })

  it('picks the row under the pointer, else the nearest end', () => {
    const rects = [
      { top: 0, bottom: 10 },
      { top: 10, bottom: 20 },
    ]
    expect(rowIndexAt(rects, 12)).toBe(1)
    expect(rowIndexAt(rects, -4)).toBe(0)
    expect(rowIndexAt(rects, 99)).toBe(1)
    expect(rowIndexAt([], 3)).toBe(-1)
  })
})

describe('reorderSubset', () => {
  it('puts the subset in its new order into the positions it held; the rest stays', () => {
    expect(reorderSubset([1, 2, 3, 4, 5], [4, 2])).toEqual([1, 4, 3, 2, 5])
    expect(reorderSubset([1, 2, 3], [3, 2, 1])).toEqual([3, 2, 1])
  })

  it('holds exactly the items of the whole, whatever the subset names', () => {
    expect(reorderSubset([1, 2, 3], [9, 2])).toEqual([1, 2, 3])
    expect(reorderSubset([1, 2, 3], [])).toEqual([1, 2, 3])
    expect([...reorderSubset([1, 2, 3, 4], [3, 3, 1])].sort()).toEqual([1, 2, 3, 4])
  })
})

describe('useReorderList by keyboard', () => {
  it('Space picks up, arrows move, Space drops; each step is announced', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    const handle = screen.getByTestId('reorder-handle-a')
    handle.focus()
    fireEvent.keyDown(handle, { key: ' ' })
    expect(screen.getByTestId('reorder-live-region').textContent).toContain('Alpha picked up')
    expect(handle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(spy).toHaveBeenLastCalledWith(['b', 'a', 'c'])
    expect(order()).toEqual(['Bravo', 'Alpha', 'Charlie'])
    expect(screen.getByTestId('reorder-live-region').textContent).toBe(
      'Alpha moved to position 2 of 3',
    )
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    fireEvent.keyDown(handle, { key: ' ' })
    expect(order()).toEqual(['Bravo', 'Charlie', 'Alpha'])
    expect(screen.getByTestId('reorder-live-region').textContent).toContain('dropped at position 3')
    expect(handle.getAttribute('aria-pressed')).toBe('false')
  })

  it('an arrow does nothing before the item is picked up', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    fireEvent.keyDown(screen.getByTestId('reorder-handle-a'), { key: 'ArrowDown' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('Escape puts the item back where it started', () => {
    render(<Harness />)
    const handle = screen.getByTestId('reorder-handle-b')
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(order()[0]).toBe('Bravo')
    fireEvent.keyDown(handle, { key: 'Escape' })
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie'])
    expect(screen.getByTestId('reorder-live-region').textContent).toContain('cancelled')
  })

  it('an edge does not move past the end', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    const handle = screen.getByTestId('reorder-handle-a')
    fireEvent.keyDown(handle, { key: ' ' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('a disabled list picks nothing up', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} disabled />)
    const handle = screen.getByTestId('reorder-handle-a')
    expect(handle).toHaveProperty('disabled', true)
  })

  it('Space on the handle does not click the row it sits in', () => {
    const onRow = vi.fn()
    render(
      <div onClick={onRow}>
        <Harness />
      </div>,
    )
    fireEvent.click(screen.getByTestId('reorder-handle-a'))
    expect(onRow).not.toHaveBeenCalled()
  })
})

describe('useReorderList by pointer', () => {
  it('dropping on another row moves the item there; the handle alone opts out of scrolling', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    layOutRows()
    const handle = screen.getByTestId('reorder-handle-a')
    expect(handle.className).toContain('touch-none')
    handle.setPointerCapture = vi.fn()
    handle.hasPointerCapture = () => false
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', clientY: 3 })
    fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 25 })
    expect(screen.getByTestId('row-c').className).toContain('bg-primary/10')
    expect(screen.getByTestId('row-a').className).toContain('opacity-60')
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'touch', clientY: 25 })
    expect(spy).toHaveBeenCalledWith(['b', 'c', 'a'])
    expect(order()).toEqual(['Bravo', 'Charlie', 'Alpha'])
    expect(screen.getByTestId('row-a').className).not.toContain('opacity-60')
  })

  it('releasing on the row it started from changes nothing', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    layOutRows()
    const handle = screen.getByTestId('reorder-handle-a')
    handle.setPointerCapture = vi.fn()
    handle.hasPointerCapture = () => false
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 3 })
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 4 })
    expect(spy).not.toHaveBeenCalled()
  })

  it('a cancelled pointer drops nothing and says so', () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    layOutRows()
    const handle = screen.getByTestId('reorder-handle-a')
    handle.setPointerCapture = vi.fn()
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', clientY: 3 })
    fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 25 })
    act(() => {
      fireEvent.pointerCancel(handle, { pointerId: 1, pointerType: 'touch' })
    })
    expect(spy).not.toHaveBeenCalled()
    expect(screen.getByTestId('reorder-live-region').textContent).toContain('cancelled')
  })

  it('a secondary mouse button starts nothing', () => {
    render(<Harness />)
    const handle = screen.getByTestId('reorder-handle-a')
    handle.setPointerCapture = vi.fn()
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'mouse', button: 2, clientY: 3 })
    expect(handle.getAttribute('aria-pressed')).toBe('false')
  })

  it('a list disabled mid-drag (a save started) drops nothing: pointer', () => {
    const spy = vi.fn()
    const view = render(<Harness spy={spy} />)
    layOutRows()
    const handle = screen.getByTestId('reorder-handle-a')
    handle.setPointerCapture = vi.fn()
    handle.hasPointerCapture = () => false
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 3 })
    fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'mouse', clientY: 25 })
    view.rerender(<Harness spy={spy} disabled />)
    // The gesture is over: the handle is no longer pressed, and a late pointer-up reorders nothing.
    expect(screen.getByTestId('reorder-handle-a').getAttribute('aria-pressed')).toBe('false')
    fireEvent.pointerUp(screen.getByTestId('reorder-handle-a'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientY: 25,
    })
    expect(spy).not.toHaveBeenCalled()
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie'])
  })

  it('a list disabled mid-drag drops nothing more: keyboard', () => {
    const spy = vi.fn()
    const view = render(<Harness spy={spy} />)
    const handle = (): HTMLElement => screen.getByTestId('reorder-handle-a')
    fireEvent.keyDown(handle(), { key: ' ' })
    fireEvent.keyDown(handle(), { key: 'ArrowDown' })
    expect(spy).toHaveBeenCalledTimes(1)
    view.rerender(<Harness spy={spy} disabled />)
    expect(handle().getAttribute('aria-pressed')).toBe('false')
    fireEvent.keyDown(handle(), { key: 'ArrowDown' })
    fireEvent.keyDown(handle(), { key: 'Escape' })
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
