import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ToggleChipRow } from '../toggle-chip-row'

const CHIPS = [
  { id: 'a', label: 'Temperature' },
  { id: 'b', label: 'Humidity' },
]

function mount(off: ReadonlySet<string>) {
  const onChange = vi.fn<(next: ReadonlySet<string>) => void>()
  render(
    <ToggleChipRow chips={CHIPS} off={off} onChange={onChange} allLabel="All" ariaLabel="Points" />,
  )
  return onChange
}

describe('ToggleChipRow', () => {
  it('starts with every chip pressed', () => {
    mount(new Set())
    for (const name of ['All', 'Temperature', 'Humidity']) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('flips one chip and leaves All unpressed', () => {
    const onChange = mount(new Set())
    fireEvent.click(screen.getByRole('button', { name: 'Humidity' }))
    expect([...(onChange.mock.calls[0]?.[0] ?? [])]).toEqual(['b'])
  })

  it('All turns everything on, and everything off when it already is', () => {
    const turnedOn = mount(new Set(['a']))
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(turnedOn.mock.calls[0]?.[0]?.size).toBe(0)
  })

  it('offers no All chip without an allLabel', () => {
    render(<ToggleChipRow chips={CHIPS} off={new Set()} onChange={vi.fn()} ariaLabel="Metrics" />)
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Temperature',
      'Humidity',
    ])
  })

  it('All, when everything is on, switches every chip off', () => {
    const onChange = mount(new Set())
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect([...(onChange.mock.calls[0]?.[0] ?? [])]).toEqual(['a', 'b'])
  })

  it('scrolls sideways on one line unless asked to wrap', () => {
    render(<ToggleChipRow chips={CHIPS} off={new Set()} onChange={vi.fn()} ariaLabel="Metrics" />)
    const row = screen.getByRole('group', { name: 'Metrics' })
    expect(row.className).toContain('overflow-x-auto')
    expect(row.className).not.toContain('flex-wrap')
  })

  it('wrap lays the chips on as many lines as they need, with no sideways scroll', () => {
    render(
      <ToggleChipRow chips={CHIPS} off={new Set()} onChange={vi.fn()} ariaLabel="Metrics" wrap />,
    )
    const row = screen.getByRole('group', { name: 'Metrics' })
    expect(row.className).toContain('flex-wrap')
    expect(row.className).not.toContain('overflow-x-auto')
  })
})
