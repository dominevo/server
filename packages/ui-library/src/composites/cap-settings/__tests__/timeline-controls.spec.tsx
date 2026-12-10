// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimelineControls } from '../TimelineControls'

const DAY = new Date(2026, 11, 3)
const BOUNDS = { fromMs: new Date(2026, 11, 3).getTime(), toMs: new Date(2026, 11, 4).getTime() }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('TimelineControls day picker', () => {
  it('a typed day is emitted as a local-midnight Date', () => {
    const onDayChange = vi.fn()
    render(
      <TimelineControls
        day={DAY}
        onDayChange={onDayChange}
        view={BOUNDS}
        dayBounds={BOUNDS}
        onViewChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Select recording day|Dec/ }))
    const input = screen.getByTestId('selector-typed')
    fireEvent.change(input, { target: { value: '2026-12-05' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onDayChange).toHaveBeenCalledTimes(1)
    expect(onDayChange.mock.calls[0]?.[0]).toEqual(new Date(2026, 11, 5))
  })

  it('refuses a day after today', () => {
    const onDayChange = vi.fn()
    render(
      <TimelineControls
        day={DAY}
        onDayChange={onDayChange}
        view={BOUNDS}
        dayBounds={BOUNDS}
        onViewChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Select recording day|Dec/ }))
    const input = screen.getByTestId('selector-typed')
    fireEvent.change(input, { target: { value: '2026-12-20' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onDayChange).not.toHaveBeenCalled()
  })
})
