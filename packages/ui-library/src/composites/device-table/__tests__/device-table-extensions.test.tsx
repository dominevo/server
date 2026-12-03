// @vitest-environment jsdom
/**
 * DeviceTable extensions the admin lists lean on: `renderName` replaces the
 * label inside the name link (the link and its navigation stay), and
 * `defaultSort` orders the rows before the operator clicks a header.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { Profiler, useState } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { DeviceTable } from '../device-table'
import type { DeviceTableRow } from '../device-table-cells'

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { writable: true, value: RO })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

const ROWS: readonly DeviceTableRow[] = [
  { id: 2, name: 'Zeta', type: 'sensor' },
  { id: 1, name: 'Alpha', type: 'sensor' },
]

describe('DeviceTable renderName', () => {
  it('replaces the label inside the link and still navigates on a plain click', () => {
    const onNavigate = vi.fn()
    render(
      <DeviceTable
        rows={ROWS}
        columns={['name']}
        filterable={false}
        onNavigate={onNavigate}
        renderName={(row) => <em>custom-{row.id}</em>}
      />,
    )
    const link = screen.getByText('custom-1').closest('a')
    if (link === null) throw new Error('the name is not a link')
    expect(link.getAttribute('href')).toBe('/devices/1')
    fireEvent.click(link)
    expect(onNavigate).toHaveBeenCalledWith('/devices/1')
  })
})

describe('DeviceTable defaultSort', () => {
  it('orders the rows by the named column before any header click', () => {
    render(
      <DeviceTable
        rows={ROWS}
        columns={['name']}
        filterable={false}
        onNavigate={() => {}}
        defaultSort={{ columnKey: 'name', dir: 'asc' }}
      />,
    )
    const order = screen.getAllByRole('link').map((a) => a.textContent)
    expect(order).toEqual(['Alpha', 'Zeta'])
  })
})

describe('DeviceTable onVisibleRowsChange', () => {
  it('a caller that keeps the visible rows in state does not re-render the table forever', () => {
    let commits = 0
    function Keeper() {
      const [visible, setVisible] = useState<readonly DeviceTableRow[]>(ROWS)
      return (
        <>
          <span data-testid="count">{visible.length}</span>
          <DeviceTable
            rows={ROWS}
            columns={['name']}
            onNavigate={() => {}}
            onVisibleRowsChange={setVisible}
          />
        </>
      )
    }
    render(
      <Profiler
        id="keeper"
        onRender={() => {
          commits += 1
          if (commits > 50) throw new Error('render loop')
        }}
      >
        <Keeper />
      </Profiler>,
    )
    expect(screen.getByTestId('count').textContent).toBe('2')
    expect(commits).toBeLessThan(50)
  })

  it('reports the same rows again when only their order changed', () => {
    const seen: (readonly DeviceTableRow[])[] = []
    const table = (rows: readonly DeviceTableRow[]) => (
      <DeviceTable
        rows={rows}
        columns={['name']}
        onNavigate={() => {}}
        filterable={false}
        onVisibleRowsChange={(visible) => seen.push(visible)}
      />
    )
    const { rerender } = render(table(ROWS))
    rerender(table([...ROWS].reverse()))
    const names = seen.map((visible) => visible.map((r) => r.name).join(','))
    expect(names[names.length - 1]).toBe(
      [...ROWS]
        .reverse()
        .map((r) => r.name)
        .join(','),
    )
    expect(names.length).toBeGreaterThan(1)
  })
})
