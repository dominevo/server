/**
 * `@dominevo/ui-library/headless` — table logic and the settle time of a question, with no DOM, no CSS, no
 * icons. Safe to bundle into a React Native plugin; guarded by
 * `__tests__/headless-dom-free.test.ts`.
 */

export { REQUEST_SETTLE_MS } from '../composites/confirm-settle'
export type { DataTablePage } from '../composites/data-table-pagination'
export { paginateRows } from '../composites/data-table-pagination'
export { fuzzyMatch } from '../composites/fuzzy-match'
export { nextTableSort, sortRowsByColumn } from '../composites/table-sort'
export type { UnitPreferences } from '../lib/unit-preferences'
export {
  DEFAULT_UNIT_PREFERENCES,
  preferenceForQuantity,
  readUnitPreferences,
  UNIT_PREFERENCES_NAMESPACE,
} from '../lib/unit-preferences'
export * from '../selector/core'
export type {
  PathCrumb,
  PathEntry,
  PathListing,
  PathListStorage,
  PathSource,
} from './path-browser-model'
export {
  appendPath,
  decodePathList,
  encodePathList,
  joinPath,
  parentPath,
  pathBreadcrumb,
  removePathAt,
  visiblePathRows,
} from './path-browser-model'
export * from './settings-form'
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
export type {
  DataTableController,
  UseDataTableOptions,
} from './use-data-table'
export { useDataTable } from './use-data-table'
