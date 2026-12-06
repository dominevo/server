import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TableDefinition } from '../table-definition'
import { useDataTable } from '../use-data-table'

interface Row {
  readonly id: string
  readonly kind: string
}

const rows: readonly Row[] = [
  { id: 'c', kind: 'cam' },
  { id: 'a', kind: 'hub' },
  { id: 'b', kind: 'cam' },
  { id: 'd', kind: 'cam' },
]

const definition: TableDefinition<Row> = {
  columns: [
    {
      id: 'id',
      label: 'Id',
      mobile: 'primary',
      value: (r) => r.id,
      sortable: true,
    },
  ],
  searchFields: [{ id: 'id', text: (r) => r.id }],
  filters: [{ kind: 'enum', id: 'kind', label: 'Kind', values: (r) => [r.kind] }],
}

const ids = (list: readonly Row[]): string => list.map((r) => r.id).join('')

describe('useDataTable', () => {
  it('search, filter and sort update the visible rows', () => {
    const { result } = renderHook(() => useDataTable(definition, rows))
    expect(ids(result.current.rows)).toBe('cabd')

    act(() => result.current.toggleFilter('kind', 'cam'))
    expect(ids(result.current.rows)).toBe('cbd')
    expect(result.current.filteredCount).toBe(3)
    expect(result.current.totalCount).toBe(4)

    act(() => result.current.toggleSort('id'))
    expect(ids(result.current.rows)).toBe('bcd')
    act(() => result.current.toggleSort('id'))
    expect(ids(result.current.rows)).toBe('dcb')
    act(() => result.current.toggleSort('id'))
    expect(result.current.sort).toBeNull()

    act(() => result.current.setSearch('b'))
    expect(ids(result.current.rows)).toBe('b')
    act(() => result.current.clearFilters())
    expect(result.current.search).toBe('')
    expect(ids(result.current.rows)).toBe('cabd')
  })

  it('pages, and a filter change returns to page 0', () => {
    const { result } = renderHook(() => useDataTable(definition, rows, { pageSize: 2 }))
    expect(result.current.page?.pageCount).toBe(2)
    act(() => result.current.setPage(1))
    expect(ids(result.current.rows)).toBe('bd')
    act(() => result.current.toggleFilter('kind', 'cam'))
    expect(result.current.page?.page).toBe(0)
    expect(ids(result.current.rows)).toBe('cb')
  })

  it('honours initial options and does not mutate the input rows', () => {
    const input = [...rows]
    const { result } = renderHook(() =>
      useDataTable(definition, input, {
        initialSort: { columnKey: 'id', dir: 'asc' },
        initialFilters: { kind: ['cam'] },
      }),
    )
    expect(ids(result.current.rows)).toBe('bcd')
    expect(ids(input)).toBe('cabd')
  })
})
