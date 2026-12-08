import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultUiText } from '../../../../contexts/ui-text'
import { sinceText } from '../since-text'
import { useAgeTick } from '../use-age-tick'

const START = 1_700_000_000_000

function Age({ changedAt }: { readonly changedAt: number }) {
  useAgeTick()
  return <span data-testid="age">{sinceText(changedAt, Date.now(), defaultUiText)}</span>
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useAgeTick', () => {
  it('ticks each second while the value is under a minute, and stops after', () => {
    vi.useFakeTimers().setSystemTime(START)
    const { getByTestId } = render(<Age changedAt={START - 2_000} />)
    expect(getByTestId('age').textContent).toBe('just now')
    act(() => {
      vi.advanceTimersByTime(4_000)
    })
    expect(getByTestId('age').textContent).toBe('6 s')
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(getByTestId('age').textContent).toBe('1 min')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never starts a timer for an old value', () => {
    vi.useFakeTimers().setSystemTime(START)
    render(<Age changedAt={START - 10 * 60_000} />)
    expect(vi.getTimerCount()).toBe(0)
  })
})
