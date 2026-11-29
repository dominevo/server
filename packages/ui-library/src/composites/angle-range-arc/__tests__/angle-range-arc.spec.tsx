import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AngleRangeArc } from '../angle-range-arc'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const base = { min: -60, max: 60, step: 5, minSpan: 30, ariaLabel: 'Horizontal', testId: 'arc' }

describe('AngleRangeArc', () => {
  it('shows the span and offers the presets the bounds allow', () => {
    render(<AngleRangeArc {...base} from={-25} to={30} onCommit={vi.fn()} />)
    expect(screen.getByTestId('arc-span').textContent).toBe('55°')
    expect(screen.queryByTestId('arc-preset-30')).not.toBeNull()
    expect(screen.queryByTestId('arc-preset-120')).not.toBeNull()
  })

  it('commits a preset at once, centred', () => {
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-10} to={10} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-preset-60'))
    expect(onCommit).toHaveBeenCalledWith({ from: -30, to: 30 })
  })

  it('debounces keyboard steps into one commit, snapped to the step', () => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-asym'))
    const handle = screen.getByTestId('arc-to')
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onCommit).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith({ from: -20, to: 30 })
  })

  it('refuses a span below minSpan from the keyboard: the handle and the span do not change', () => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-15} to={15} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-asym'))
    const to = screen.getByTestId('arc-to')
    fireEvent.keyDown(to, { key: 'ArrowLeft' })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(to.getAttribute('aria-valuenow')).toBe('15')
    expect(screen.getByTestId('arc-span').textContent).toBe('30°')
    expect(onCommit).not.toHaveBeenCalled()
    // The same setup does commit a legal move, so the silence above is the refusal.
    fireEvent.keyDown(to, { key: 'ArrowRight' })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onCommit).toHaveBeenCalledWith({ from: -15, to: 20 })
  })

  it.each([
    ['Home', 'arc-from', { from: -60, to: 20 }],
    ['End', 'arc-to', { from: -20, to: 60 }],
    ['PageUp', 'arc-to', { from: -20, to: 50 }],
    ['PageDown', 'arc-to', { from: -20, to: 10 }],
  ] as const)('%s moves a handle in one commit', (key, id, expected) => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-asym'))
    fireEvent.keyDown(screen.getByTestId(id), { key })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith(expected)
  })

  it('commits once per pointer gesture, on release', () => {
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-asym'))
    const svg = screen.getByRole('group', { name: 'Horizontal' })
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 240, 140)
    // Angle a on the horizontal arc: x = 120 + 110 sin a, y = 16 + 110 cos a.
    const at = (deg: number) => ({
      clientX: 120 + 110 * Math.sin((deg * Math.PI) / 180),
      clientY: 16 + 110 * Math.cos((deg * Math.PI) / 180),
    })
    fireEvent.pointerDown(svg, { pointerId: 1, ...at(20) })
    fireEvent.pointerMove(svg, { pointerId: 1, ...at(30) })
    fireEvent.pointerMove(svg, { pointerId: 1, ...at(40) })
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.pointerUp(svg, { pointerId: 1, ...at(40) })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith({ from: -20, to: 40 })
  })

  it('draws a focus ring on the focused handle', () => {
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={vi.fn()} />)
    expect(screen.queryByTestId('arc-focus')).toBeNull()
    fireEvent.focus(screen.getByTestId('arc-to'))
    expect(screen.queryByTestId('arc-focus')).not.toBeNull()
    fireEvent.blur(screen.getByTestId('arc-to'))
    expect(screen.queryByTestId('arc-focus')).toBeNull()
  })

  it('takes the served value back when a commit is refused', () => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-preset-60'))
    expect(screen.getByTestId('arc-span').textContent).toBe('60°')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByTestId('arc-span').textContent).toBe('40°')
  })

  it('keeps the committed value once the server confirms it', () => {
    vi.useFakeTimers()
    const { rerender } = render(<AngleRangeArc {...base} from={-20} to={20} onCommit={vi.fn()} />)
    fireEvent.click(screen.getByTestId('arc-preset-60'))
    rerender(<AngleRangeArc {...base} from={-30} to={30} onCommit={vi.fn()} />)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByTestId('arc-span').textContent).toBe('60°')
  })

  it('starts symmetric when the range is centred, and moves both ends', () => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} onCommit={onCommit} />)
    fireEvent.keyDown(screen.getByTestId('arc-to'), { key: 'ArrowRight' })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onCommit).toHaveBeenCalledWith({ from: -25, to: 25 })
  })

  it('takes no input when disabled', () => {
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-20} to={20} disabled onCommit={onCommit} />)
    fireEvent.click(screen.getByTestId('arc-preset-60'))
    expect(onCommit).not.toHaveBeenCalled()
  })
})
