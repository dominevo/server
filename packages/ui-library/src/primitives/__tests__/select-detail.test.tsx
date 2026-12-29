// @vitest-environment jsdom
/** The optional second line of a `Select` option (planning#1715): it wraps, and reads when disabled. */
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DESKTOP, PHONE, setWindowSize } from '../../selector/web/__tests__/selector-test-utils'
import { selectRows } from '../../testing/select-option'
import { Select } from '../select'

const REASON = 'It needs a single camera: this rule has 3.'
const OPTIONS = [
  { value: 'a', label: 'Alpha', detail: 'The first one.' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma', detail: REASON, disabled: true },
]

afterEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

describe.each([
  ['popover', DESKTOP],
  ['sheet', PHONE],
])('Select with a second line per option, as a %s', (_kind, size) => {
  const open = (): HTMLElement => {
    setWindowSize(size.width, size.height)
    render(<Select aria-label="Mode" value="a" options={OPTIONS} />)
    const trigger = screen.getByRole('combobox')
    fireEvent.click(trigger)
    return trigger
  }

  it('names the option by its label and describes it by the line', () => {
    open()
    const gamma = screen.getByRole('option', { name: 'Gamma', description: REASON })
    expect(gamma.getAttribute('aria-disabled')).toBe('true')
    const beta = screen.getByRole('option', { name: 'Beta' })
    expect(beta.hasAttribute('aria-describedby')).toBe(false)
  })

  it('wraps the line, and does not dim it with the disabled label', () => {
    open()
    const line = screen.getByText(REASON)
    expect(line.className).not.toContain('truncate')
    expect(line.className).toContain('text-foreground-muted')
    const row = screen.getByRole('option', { name: 'Gamma' })
    expect(row.className).not.toContain('opacity-50')
    expect(row.className).toContain('text-foreground-disabled')
  })

  it('shows the label alone on the closed field, and to the row helper', () => {
    const trigger = open()
    expect(trigger.textContent).toBe('Alpha')
    expect(selectRows(trigger).map((row) => row.label)).toEqual(['Alpha', 'Beta', 'Gamma'])
  })
})
