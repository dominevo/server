// @vitest-environment jsdom
/**
 * The custom range of the Detection filters is two `Selector kind="date"`
 * controls. The emitted `DateRange` keeps the contract of the native inputs it
 * replaced: `fromMs` is the start of the local day, `toMs` the last ms of it.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DateRangeFilter } from '../DateRangeFilter'

const NOW = new Date(2026, 11, 9, 12, 0, 0)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function typeInto(triggerName: RegExp, text: string): void {
  fireEvent.click(screen.getByRole('button', { name: triggerName }))
  const input = screen.getByTestId('selector-typed')
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('DateRangeFilter', () => {
  it('a typed from date emits the local start of that day, an open end stays null', () => {
    const onChange = vi.fn()
    render(<DateRangeFilter onChange={onChange} />)
    typeInto(/From date/i, '2026-12-03')
    expect(onChange).toHaveBeenLastCalledWith({
      fromMs: new Date(2026, 11, 3, 0, 0, 0, 0).getTime(),
      toMs: null,
    })
  })

  it('a typed to date emits the last millisecond of that local day', () => {
    const onChange = vi.fn()
    render(<DateRangeFilter onChange={onChange} />)
    typeInto(/To date/i, '2026-12-07')
    expect(onChange).toHaveBeenLastCalledWith({
      fromMs: null,
      toMs: new Date(2026, 11, 7, 23, 59, 59, 999).getTime(),
    })
  })

  it('the To bound refuses a day before From', () => {
    const onChange = vi.fn()
    render(<DateRangeFilter onChange={onChange} />)
    typeInto(/From date/i, '2026-12-05')
    onChange.mockClear()
    typeInto(/To date/i, '2026-12-01')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a preset still emits a window relative to the pinned clock', () => {
    const onChange = vi.fn()
    render(<DateRangeFilter onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '24h' }))
    const arg = onChange.mock.calls.at(-1)?.[0] as { fromMs: number | null }
    expect(arg.fromMs).toBe(NOW.getTime() - 24 * 3_600_000)
  })
})
