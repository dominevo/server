/**
 * `@dominevo/ui-library/headless` — table logic with no DOM, no CSS, no
 * icons. Safe to bundle into a React Native plugin; guarded by
 * `__tests__/headless-dom-free.test.ts`.
 */
export type {
  TableBooleanFilter,
  TableColumn,
  TableDefinition,
  TableEnumFilter,
  TableFilter,
  TableFilterModel,
  TableFilterOption,
  TableFilterSelection,
  TableModel,
  TablePageModel,
  TableSearchField,
  TableSortDirection,
  TableSortState,
  TableSortValue,
  TableState,
} from './table-definition'
export {
  deriveTableModel,
  filterTableRows,
  initialTableState,
  isTableFilterActive,
  sortTableRows,
  toggleTableFilterValue,
  toggleTableSort,
} from './table-model'
export { useDataTable } from './use-data-table'
export type {
  DataTableController,
  UseDataTableOptions,
} from './use-data-table'
export { fuzzyMatch, normalizeForSearch } from '../composites/fuzzy-match'
export { paginateRows } from '../composites/data-table-pagination'
export type { DataTablePage } from '../composites/data-table-pagination'
export { nextTableSort, sortRowsByColumn } from '../composites/table-sort'
export * from '../selector/core'
