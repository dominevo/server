// @vitest-environment jsdom
/**
 * The controls column has one width bound for every device type (planning#1567):
 * a longer control folds inside its cell, and stays reachable whole.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTROLS_CELL_MAX_CLASS, ROW_FOLD_CLASS } from '../fleet-columns'
import { FleetControlsBound } from '../fleet-controls-bound'

/** What the browser would lay out: the bound of the cell, the natural width of its content. */
const layout = { bound: 272, natural: 0 }

beforeEach(() => {
  layout.bound = 272
  layout.natural = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    if (el.hasAttribute('data-controls-cell')) style.maxWidth = `${String(layout.bound)}px`
    return style
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => layout.natural)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const control: ReactNode = (
  <>
    <button type="button">On</button>
    <span data-row-fold="">
      <button type="button">Speed</button>
    </span>
  </>
)

function renderCell(phone: boolean, onRowClick: () => void = () => undefined) {
  return render(
    <div onClick={onRowClick}>
      <FleetControlsBound phone={phone} controls={control} allControls={control}>
        <i data-testid="dot" />
      </FleetControlsBound>
    </div>,
  )
}

const cellOf = (container: HTMLElement): HTMLElement => {
  const cell = container.querySelector<HTMLElement>('[data-controls-cell]')
  if (cell === null) throw new Error('no controls cell')
  return cell
}
const isFolded = (container: HTMLElement): boolean => {
  const speed = cellOf(container).querySelector('[data-row-fold]')
  return [...cellOf(container).querySelectorAll('span')].some(
    (el) => el.classList.contains(ROW_FOLD_CLASS) && el.contains(speed),
  )
}

describe('<FleetControlsBound>', () => {
  it('carries the one bound at every breakpoint, whatever it holds', () => {
    const { container } = renderCell(false)
    for (const cls of CONTROLS_CELL_MAX_CLASS.split(' ')) {
      expect(cellOf(container).classList.contains(cls)).toBe(true)
    }
  })

  it('a control that fits is drawn whole, with no "more controls"', () => {
    layout.natural = 260
    const { container } = renderCell(false)
    expect(isFolded(container)).toBe(false)
    expect(screen.queryByLabelText('More controls')).toBeNull()
  })

  it('a control past the bound folds, and "more controls" opens it whole', () => {
    layout.natural = 400
    const onRowClick = vi.fn()
    const { container } = renderCell(false, onRowClick)
    expect(isFolded(container)).toBe(true)
    expect(screen.getAllByText('Speed')).toHaveLength(1)

    fireEvent.click(screen.getByLabelText('More controls'))
    const whole = screen.getByRole('dialog')
    expect(whole.textContent).toContain('Speed')
    expect(whole.closest('[data-controls-cell]')).toBeNull()

    fireEvent.click(screen.getAllByText('Speed')[1] ?? whole)
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('folded content does not unfold the row by being short; a wider bound does', () => {
    layout.natural = 290
    const { container } = renderCell(false)
    expect(isFolded(container)).toBe(true)
    layout.natural = 120
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(isFolded(container)).toBe(true)
    layout.bound = 304
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(isFolded(container)).toBe(false)
  })

  it('a phone row is always folded and leaves the rest to its sheet', () => {
    const { container } = renderCell(true)
    expect(isFolded(container)).toBe(true)
    expect(screen.queryByLabelText('More controls')).toBeNull()
  })
})
