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

  it('refuses a span below minSpan from the keyboard', () => {
    vi.useFakeTimers()
    const onCommit = vi.fn()
    render(<AngleRangeArc {...base} from={-15} to={15} onCommit={onCommit} />)
    fireEvent.keyDown(screen.getByTestId('arc-to'), { key: 'ArrowLeft' })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onCommit).not.toHaveBeenCalled()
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
