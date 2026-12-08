import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LastSeen, LAST_SEEN_REFRESH_MS } from '../last-seen'
import { lastSeenSortValue } from '../../device-table/last-seen-column'

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0)

describe('LastSeen', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('renders a relative text for a known stamp', () => {
    render(<LastSeen lastSeenAt={NOW - 3 * 60_000} />)
    expect(screen.getByTestId('last-seen').textContent).toBe('seen 3m ago')
  })

  it('renders nothing when unknown, zero or implausible', () => {
    const { container, rerender } = render(<LastSeen />)
    expect(container.textContent).toBe('')
    rerender(<LastSeen lastSeenAt={0} />)
    expect(container.textContent).toBe('')
    rerender(<LastSeen lastSeenAt={null} />)
    expect(container.textContent).toBe('')
  })

  it('carries the exact local date and time in the tooltip', () => {
    render(<LastSeen lastSeenAt={NOW - 60_000} />)
    expect(screen.getByRole('tooltip').textContent).toBe(
      new Date(NOW - 60_000).toLocaleString('en-US'),
    )
  })

  it('refreshes once a minute as time passes', () => {
    render(<LastSeen lastSeenAt={NOW - 60_000} />)
    expect(screen.getByTestId('last-seen').textContent).toBe('seen 1m ago')
    act(() => {
      vi.advanceTimersByTime(LAST_SEEN_REFRESH_MS * 2)
    })
    expect(screen.getByTestId('last-seen').textContent).toBe('seen 3m ago')
  })
})

describe('LastSeen shared ticker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('runs exactly one interval for N instances and clears it when all unmount', () => {
    const setSpy = vi.spyOn(globalThis, 'setInterval')
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const view = render(
      <>
        {[1, 2, 3, 4, 5].map((n) => (
          <LastSeen key={n} lastSeenAt={NOW - n * 60_000} />
        ))}
      </>,
    )
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(clearSpy).not.toHaveBeenCalled()
    view.unmount()
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    setSpy.mockRestore()
    clearSpy.mockRestore()
  })
})

describe('lastSeenSortValue', () => {
  it('keeps real stamps and maps unknown / implausible to null (sorted last by DataTable)', () => {
    expect(lastSeenSortValue(NOW)).toBe(NOW)
    expect(lastSeenSortValue(undefined)).toBeNull()
    expect(lastSeenSortValue(null)).toBeNull()
    expect(lastSeenSortValue(0)).toBeNull()
    expect(lastSeenSortValue(1)).toBeNull()
  })
})
