// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryWindowBar } from '../HistoryWindowBar'

const FROM = new Date(2026, 11, 1, 8, 0).getTime()
const TO = new Date(2026, 11, 8, 20, 30).getTime()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function typeInto(name: string, text: string): void {
  fireEvent.click(screen.getByTestId(`history-window-${name}`))
  const input = screen.getByTestId('selector-typed')
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('HistoryWindowBar custom window', () => {
  const render0 = (onCustomChange: (w: { from: number; to: number }) => void): void => {
    render(
      <HistoryWindowBar
        value="custom"
        onChange={vi.fn()}
        custom={{ from: FROM, to: TO }}
        onCustomChange={onCustomChange}
      />,
    )
  }

  it('a typed instant keeps the epoch-ms contract, in the local zone', () => {
    const onCustomChange = vi.fn()
    render0(onCustomChange)
    typeInto('from', '2026-12-02 09:15')
    expect(onCustomChange).toHaveBeenCalledWith({
      from: new Date(2026, 11, 2, 9, 15).getTime(),
      to: TO,
    })
  })

  it('refuses a from that is not before the end', () => {
    const onCustomChange = vi.fn()
    render0(onCustomChange)
    typeInto('from', '2026-12-09 09:15')
    expect(onCustomChange).not.toHaveBeenCalled()
  })
})
