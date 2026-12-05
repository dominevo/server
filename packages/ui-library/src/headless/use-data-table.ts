/**
 * `useDataTable` — the table model as a React hook. React only: no DOM, no
 * styling, so a React Native bundle uses it as the web `DataTable` would.
 */
import { useCallback, useMemo, useState } from 'react'
import type { TableDefinition, TableModel, TableSortState, TableState } from './table-definition'
import {
  deriveTableModel,
  initialTableState,
  toggleTableFilterValue,
  toggleTableSort,
} from './table-model'

export interface UseDataTableOptions {
  /** Absent = no paging. */
  readonly pageSize?: number
  readonly initialSearch?: string
  readonly initialFilters?: TableState['filters']
  /** Overrides `definition.defaultSort`; `null` = unsorted. */
  readonly initialSort?: TableSortState | null
}

export interface DataTableController<Row> extends TableModel<Row> {
  readonly search: string
  readonly sort: TableSortState | null
  readonly setSearch: (text: string) => void
  readonly toggleFilter: (filterId: string, value: string) => void
  readonly setFilter: (filterId: string, values: readonly string[]) => void
  readonly clearFilters: () => void
  readonly setSort: (sort: TableSortState | null) => void
  /** Header click: none → asc → desc → none; ignored for an unsortable column. */
  readonly toggleSort: (columnId: string) => void
  readonly setPage: (page: number) => void
}

export function useDataTable<Row>(
  definition: TableDefinition<Row>,
  rows: readonly Row[],
  options: UseDataTableOptions = {},
): DataTableController<Row> {
  const { pageSize, initialSearch, initialFilters, initialSort } = options
  const [state, setState] = useState<TableState>(() =>
    initialTableState(definition, {
      ...(initialSearch !== undefined ? { search: initialSearch } : {}),
      ...(initialFilters !== undefined ? { filters: initialFilters } : {}),
      ...(initialSort !== undefined ? { sort: initialSort } : {}),
    }),
  )

  const model = useMemo(
    () => deriveTableModel(definition, rows, state, pageSize),
    [definition, rows, state, pageSize],
  )

  const setSearch = useCallback((search: string) => {
    setState((s) => ({ ...s, search, page: 0 }))
  }, [])
  const toggleFilter = useCallback((filterId: string, value: string) => {
    setState((s) => toggleTableFilterValue(s, filterId, value))
  }, [])
  const setFilter = useCallback((filterId: string, values: readonly string[]) => {
    setState((s) => ({ ...s, page: 0, filters: { ...s.filters, [filterId]: [...values] } }))
  }, [])
  const clearFilters = useCallback(() => {
    setState((s) => ({ ...s, page: 0, search: '', filters: {} }))
  }, [])
  const setSort = useCallback((sort: TableSortState | null) => {
    setState((s) => ({ ...s, sort, page: 0 }))
  }, [])
  const toggleSort = useCallback(
    (columnId: string) => {
      setState((s) => ({ ...s, sort: toggleTableSort(definition, s.sort, columnId), page: 0 }))
    },
    [definition],
  )
  const setPage = useCallback((page: number) => {
    setState((s) => ({ ...s, page }))
  }, [])

  return {
    ...model,
    search: state.search,
    sort: state.sort,
    setSearch,
    toggleFilter,
    setFilter,
    clearFilters,
    setSort,
    toggleSort,
    setPage,
  }
}
