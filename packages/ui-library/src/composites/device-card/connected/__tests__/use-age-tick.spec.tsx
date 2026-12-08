import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultUiText } from '../../../../contexts/ui-text'
import { sinceText } from '../since-text'
import { useAgeTick } from '../use-age-tick'

const START = 1_700_000_000_000

function Age({ id, changedAt }: { readonly id: string; readonly changedAt: number }) {
  useAgeTick(changedAt)
  return <span data-testid={id}>{sinceText(changedAt, Date.now(), defaultUiText)}</span>
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useAgeTick', () => {
  it('ticks each second while the value is under a minute, and stops after', () => {
    vi.useFakeTimers().setSystemTime(START)
    const { getByTestId } = render(<Age id="a" changedAt={START - 2_000} />)
    expect(getByTestId('a').textContent).toBe('just now')
    act(() => {
      vi.advanceTimersByTime(4_000)
    })
    expect(getByTestId('a').textContent).toBe('6 s')
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(getByTestId('a').textContent).toBe('1 min')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never starts a timer for an old value', () => {
    vi.useFakeTimers().setSystemTime(START)
    render(<Age id="a" changedAt={START - 10 * 60_000} />)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('decides per card: a young and an old card in one tree', () => {
    vi.useFakeTimers().setSystemTime(START)
    const { getByTestId } = render(
      <>
        <Age id="young" changedAt={START - 1_000} />
        <Age id="old" changedAt={START - 10 * 60_000} />
      </>,
    )
    // Exactly one timer: the young card's. The old card schedules nothing.
    expect(vi.getTimerCount()).toBe(1)
    act(() => {
      vi.advanceTimersByTime(9_000)
    })
    expect(getByTestId('young').textContent).toBe('10 s')
    expect(getByTestId('old').textContent).toBe('10 min')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('clears its timer on unmount', () => {
    vi.useFakeTimers().setSystemTime(START)
    const { unmount } = render(<Age id="a" changedAt={START - 1_000} />)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
