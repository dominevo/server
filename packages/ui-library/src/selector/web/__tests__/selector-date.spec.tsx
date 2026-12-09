import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Selector } from '../Selector'
import { DESKTOP, PHONE, setWindowSize } from './selector-test-utils'

afterEach(cleanup)
const at = (y: number, m: number, d: number): number => new Date(y, m, d).getTime()

describe('Selector kind="date"', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('opens on the months of the value, then days; a day tap commits and closes', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="date"
        label="Date"
        value={at(2026, 11, 9)}
        onChange={onChange}
        locale="en-GB"
        testId="sel"
      />,
    )
    fireEvent.click(screen.getByTestId('sel'))
    expect(screen.getByRole('grid')).toBeTruthy()
    fireEvent.click(screen.getByRole('gridcell', { name: /Dec/ }))
    fireEvent.click(screen.getByRole('gridcell', { name: '15' }))
    expect(onChange).toHaveBeenCalledWith(at(2026, 11, 15))
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('disables months and days outside the bounds', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="date"
        label="Date"
        value={at(2026, 11, 9)}
        onChange={onChange}
        locale="en-GB"
        minMs={at(2026, 10, 20)}
        maxMs={at(2026, 11, 20)}
        testId="sel"
      />,
    )
    fireEvent.click(screen.getByTestId('sel'))
    expect(
      screen.getByRole('gridcell', { name: /Oct/ }) instanceof HTMLButtonElement &&
        screen.getByRole('gridcell', { name: /Oct/ }).disabled,
    ).toBe(true)
    expect(
      screen.getByRole('gridcell', { name: /Nov/ }) instanceof HTMLButtonElement &&
        screen.getByRole('gridcell', { name: /Nov/ }).disabled,
    ).toBe(false)
    fireEvent.click(screen.getByRole('gridcell', { name: /Dec/ }))
    fireEvent.click(screen.getByRole('gridcell', { name: '25' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('offers an All dates row only when allowed, and it commits null', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <Selector kind="date" label="Date" value={null} onChange={onChange} testId="sel" />,
    )
    fireEvent.click(screen.getByTestId('sel'))
    expect(screen.queryByTestId('selector-all-dates')).toBeNull()
    rerender(
      <Selector kind="date" label="Date" value={null} onChange={onChange} allowAll testId="sel" />,
    )
    fireEvent.click(screen.getByTestId('selector-all-dates'))
    expect(onChange).toHaveBeenCalledWith(null)
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('a day is a sheet cell on a phone too', () => {
    setWindowSize(PHONE.width, PHONE.height)
    render(
      <Selector kind="date" label="Date" value={at(2026, 11, 9)} onChange={vi.fn()} testId="sel" />,
    )
    fireEvent.click(screen.getByTestId('sel'))
    expect(screen.getByRole('dialog', { name: 'Date' }).getAttribute('aria-modal')).toBe('true')
  })
})

describe('Selector kind="datetime"', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('composes a value: a day tap does not commit, Done does, with the chosen time', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="datetime"
        label="When"
        value={new Date(2026, 11, 9, 8, 30).getTime()}
        onChange={onChange}
        locale="en-GB"
        testId="sel"
      />,
    )
    fireEvent.click(screen.getByTestId('sel'))
    fireEvent.click(screen.getByRole('gridcell', { name: /Dec/ }))
    fireEvent.click(screen.getByRole('gridcell', { name: '15' }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Minute'), { target: { value: '45' } })
    fireEvent.click(screen.getByTestId('selector-done'))
    expect(onChange).toHaveBeenCalledWith(new Date(2026, 11, 15, 14, 45).getTime())
    expect(screen.queryByRole('grid')).toBeNull()
  })
})
