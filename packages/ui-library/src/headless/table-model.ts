/**
 * Pure table logic: search → filter → sort → page. No React.
 *
 * Reuses the functions `DataTable` already ran on (`fuzzyMatch`,
 * `filterDataTableRows`, `sortRowsByColumn`, `paginateRows`) — there is one
 * copy of each rule.
 */
import {
  type DataTableFacetGroupConfig,
  type DataTableFilterConfig,
  dataTableFacetGroups,
  filterDataTableRows,
} from '../composites/data-table-filter'
import { paginateRows } from '../composites/data-table-pagination'
import { nextTableSort, sortRowsByColumn } from '../composites/table-sort'
import type {
  TableColumn,
  TableDefinition,
  TableFilter,
  TableFilterModel,
  TableModel,
  TablePageModel,
  TableSortState,
  TableState,
} from './table-definition'

const BOOLEAN_OPTIONS: readonly string[] = ['true', 'false']

export function initialTableState<Row>(
  definition: TableDefinition<Row>,
  overrides?: Partial<TableState>,
): TableState {
  return {
    search: '',
    filters: {},
    sort: definition.defaultSort ?? null,
    page: 0,
    ...overrides,
  }
}

function filterValues<Row>(filter: TableFilter<Row>, row: Row): readonly string[] {
  return filter.kind === 'enum' ? filter.values(row) : [String(filter.test(row))]
}

function facetGroupOf<Row>(filter: TableFilter<Row>): DataTableFacetGroupConfig<Row> {
  return { id: filter.id, values: (row: Row) => filterValues(filter, row) }
}

function filterConfig<Row>(definition: TableDefinition<Row>): DataTableFilterConfig<Row> {
  const fields = definition.searchFields ?? []
  return {
    searchText: (row) => fields.map((field) => field.text(row)),
    facetGroups: (definition.filters ?? []).map(facetGroupOf),
  }
}

/** Search + filters, in incoming order. */
export function filterTableRows<Row>(
  definition: TableDefinition<Row>,
  rows: readonly Row[],
  state: Pick<TableState, 'search' | 'filters'>,
): readonly Row[] {
  return filterDataTableRows(
    rows,
    { search: state.search, facets: [], groups: state.filters },
    filterConfig(definition),
  )
}

/** The column behind a sort state — only when it is sortable. */
function sortColumn<Row>(
  definition: TableDefinition<Row>,
  sort: TableSortState | null,
): TableColumn<Row> | null {
  if (sort === null) return null
  const column = definition.columns.find((c) => c.id === sort.columnKey)
  return column !== undefined && column.sortable === true ? column : null
}

/** The text a column contributes to one row. */
export function tableColumnText<Row>(column: TableColumn<Row>, row: Row): string {
  if (column.text !== undefined) return column.text(row) ?? ''
  const value = column.value(row)
  return value === null ? '' : String(value)
}

/** Tie-break of two rows the sort column ranks equal: primary text, then the row key. */
function tieBreak<Row>(definition: TableDefinition<Row>, a: Row, b: Row): number {
  const primary = definition.columns.find((c) => c.mobile === 'primary')
  if (primary !== undefined) {
    const byName = tableColumnText(primary, a).localeCompare(tableColumnText(primary, b))
    if (byName !== 0) return byName
  }
  const key = definition.rowKey
  return key === undefined ? 0 : key(a).localeCompare(key(b))
}

/** A new array ordered by `sort`; an unknown or unsortable column keeps incoming order. */
export function sortTableRows<Row>(
  definition: TableDefinition<Row>,
  rows: readonly Row[],
  sort: TableSortState | null,
): readonly Row[] {
  const column = sortColumn(definition, sort)
  if (sort === null || column === null) return [...rows]
  const compare = column.compare
  const primary = (a: Row, b: Row): number => tieBreak(definition, a, b)
  if (compare === undefined) {
    // `sortRowsByColumn` is stable: sort by the tie-break first, then by the column.
    return sortRowsByColumn(rows.toSorted(primary), sort, column.value)
  }
  const factor = sort.dir === 'asc' ? 1 : -1
  return rows.toSorted((a, b) => factor * compare(a, b) || primary(a, b))
}

/** The header-click toggle (none → asc → desc → none), only for sortable columns. */
export function toggleTableSort<Row>(
  definition: TableDefinition<Row>,
  current: TableSortState | null,
  columnId: string,
): TableSortState | null {
  const column = definition.columns.find((c) => c.id === columnId)
  if (column === undefined || column.sortable !== true) return current
  return nextTableSort(current, columnId)
}

/** Add `value` to, or remove it from, filter `filterId`'s selection. */
export function toggleTableFilterValue(
  state: TableState,
  filterId: string,
  value: string,
): TableState {
  const current = state.filters[filterId] ?? []
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  return { ...state, page: 0, filters: { ...state.filters, [filterId]: next } }
}

export function isTableFilterActive(state: Pick<TableState, 'search' | 'filters'>): boolean {
  return (
    state.search.trim() !== '' || Object.values(state.filters).some((values) => values.length > 0)
  )
}

function filterModels<Row>(
  definition: TableDefinition<Row>,
  rows: readonly Row[],
  state: TableState,
): readonly TableFilterModel[] {
  const filters = definition.filters ?? []
  const derived = dataTableFacetGroups(rows, filters.map(facetGroupOf))
  return filters.map((filter) => {
    const facets = derived.find((g) => g.id === filter.id)?.facets ?? []
    const counts = new Map(facets.map((f) => [f.value, f.count]))
    const given = filter.kind === 'boolean' ? BOOLEAN_OPTIONS : filter.options
    const values = given ?? facets.map((f) => f.value)
    const chosen = state.filters[filter.id] ?? []
    return {
      id: filter.id,
      labelKey: filter.labelKey,
      label: filter.label,
      options: values.map((value) => ({
        value,
        count: counts.get(value) ?? 0,
        selected: chosen.includes(value),
      })),
    }
  })
}

/** The whole derivation. `pageSize` undefined = no paging. */
export function deriveTableModel<Row>(
  definition: TableDefinition<Row>,
  rows: readonly Row[],
  state: TableState,
  pageSize?: number,
): TableModel<Row> {
  const filtered = filterTableRows(definition, rows, state)
  const sorted = sortTableRows(definition, filtered, state.sort)
  let page: TablePageModel | null = null
  let visible = sorted
  if (pageSize !== undefined) {
    const paged = paginateRows(sorted, state.page, pageSize)
    visible = paged.pageRows
    page = {
      page: paged.page,
      pageCount: paged.pageCount,
      pageSize: Math.max(1, Math.floor(pageSize)),
      from: paged.from,
      to: paged.to,
    }
  }
  return {
    rows: visible,
    totalCount: rows.length,
    filteredCount: filtered.length,
    filters: filterModels(definition, rows, state),
    filtersActive: isTableFilterActive(state),
    page,
  }
}
