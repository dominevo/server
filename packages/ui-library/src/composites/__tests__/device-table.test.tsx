// @vitest-environment jsdom
/**
 * DeviceTable: one navigation path, a real link on the name, selection over the
 * FILTERED rows, and the filter order Type -> Role -> Integration.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type JSX } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DeviceTable } from '../device-table/device-table'
import type { DeviceTableRow } from '../device-table/device-table-cells'
import {
  deselectFiltered,
  filteredSelectionState,
  selectFiltered,
} from '../device-table/device-table-selection'

const ROWS: readonly DeviceTableRow[] = [
  { id: 11, name: 'Hall camera', type: 'camera', role: 'camera', online: true, integrationId: 'a' },
  { id: 12, name: 'Door lock', type: 'lock', role: 'lock', online: true, integrationId: 'b' },
  {
    id: 13,
    name: 'Kitchen camera',
    type: 'camera',
    role: 'camera',
    online: false,
    integrationId: 'a',
  },
]
const INTEGRATIONS: Readonly<Record<string, string>> = { a: 'Alpha', b: 'Beta' }
const integrationOf = (row: DeviceTableRow): { id: string; label: string } | null =>
  row.integrationId ? { id: row.integrationId, label: INTEGRATIONS[row.integrationId] ?? '' } : null

function Harness({
  onNavigate,
  onSelect,
  rowClick,
}: {
  readonly rowClick?: 'none' | 'select' | ((row: DeviceTableRow) => void)
  readonly onNavigate?: (path: string) => void
  readonly onSelect?: (keys: ReadonlySet<string>) => void
}): JSX.Element {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  return (
    <DeviceTable
      rows={ROWS}
      {...(rowClick !== undefined ? { rowClick } : {})}
      {...(onNavigate !== undefined ? { onNavigate } : {})}
      integrationOf={integrationOf}
      selection={{
        selected,
        onChange: (next) => {
          setSelected(next)
          onSelect?.(next)
        },
      }}
    />
  )
}

describe('DeviceTable navigation', () => {
  it('a row click is not navigation: the name is the link', () => {
    const onNavigate = vi.fn()
    render(<Harness onNavigate={onNavigate} />)
    const row = screen.getByText('Door lock').closest('tr')
    expect(row).toBeInstanceOf(HTMLElement)
    if (row) fireEvent.click(row)
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('rowClick="select" makes a row click toggle its selection', () => {
    let last: ReadonlySet<string> = new Set()
    render(<Harness rowClick="select" onSelect={(next) => (last = next)} />)
    const row = screen.getByText('Door lock').closest('tr')
    if (row) fireEvent.click(row)
    expect([...last]).toEqual(['12'])
  })

  it('rowClick as a function gets the clicked row', () => {
    const onRow = vi.fn()
    render(<Harness rowClick={onRow} />)
    const row = screen.getByText('Door lock').closest('tr')
    if (row) fireEvent.click(row)
    expect(onRow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 12 }))
  })

  it('the name is a real link and its click fires exactly one navigation', () => {
    const onNavigate = vi.fn()
    render(<Harness onNavigate={onNavigate} />)
    const link = screen.getByRole('link', { name: 'Hall camera' })
    expect(link.getAttribute('href')).toBe('/devices/11')
    fireEvent.click(link)
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/devices/11')
  })

  it('a modified click on the link is left to the browser', () => {
    const onNavigate = vi.fn()
    render(<Harness onNavigate={onNavigate} />)
    fireEvent.click(screen.getByRole('link', { name: 'Hall camera' }), { ctrlKey: true })
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('a row checkbox selects and never navigates', () => {
    const onNavigate = vi.fn()
    let last: ReadonlySet<string> = new Set()
    const onSelect = (next: ReadonlySet<string>): void => {
      last = next
    }
    render(<Harness onNavigate={onNavigate} onSelect={onSelect} />)
    fireEvent.click(screen.getByLabelText('Select Door lock'))
    expect(onNavigate).not.toHaveBeenCalled()
    expect([...last]).toEqual(['12'])
  })
})

describe('DeviceTable selection over filtered rows', () => {
  it('select-all takes only the rows the search leaves', () => {
    let last: ReadonlySet<string> = new Set()
    const onSelect = (next: ReadonlySet<string>): void => {
      last = next
    }
    render(<Harness onNavigate={vi.fn()} onSelect={onSelect} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'camera' } })
    fireEvent.click(screen.getByRole('button', { name: 'Select all 2' }))
    expect([...last].sort()).toEqual(['11', '13'])
  })

  it('the pure helpers keep hidden selections', () => {
    const selected = new Set(['12'])
    expect([...selectFiltered(selected, ['11', '13'])].sort()).toEqual(['11', '12', '13'])
    expect([...deselectFiltered(new Set(['11', '12']), ['11'])]).toEqual(['12'])
    expect(filteredSelectionState(new Set(['11']), ['11', '13'])).toEqual({
      selectedCount: 1,
      all: false,
    })
  })
})

describe('DeviceTable filter order', () => {
  it('reads Type, then Role, then Integration', () => {
    const { container } = render(<Harness onNavigate={vi.fn()} />)
    const bar = container.firstElementChild as HTMLElement
    const text = within(bar)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '')
    const typeAt = text.findIndex((s) => s.startsWith('Type'))
    const roleAt = text.findIndex((s) => s.startsWith('Role'))
    const integrationAt = text.findIndex((s) => s.startsWith('Integration'))
    expect(typeAt).toBeGreaterThanOrEqual(0)
    expect(roleAt).toBeGreaterThan(typeAt)
    expect(integrationAt).toBeGreaterThan(roleAt)
  })
})
