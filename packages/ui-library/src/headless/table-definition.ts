/**
 * Declarative table definition — the platform-neutral half of a table.
 *
 * Pure types, no React, no DOM. A web `DataTable` and a React Native list both
 * render the model derived from one of these, so search, filter, sort and
 * paging cannot drift between platforms.
 */
import type { TableSortState, TableSortValue } from '../composites/table-sort'

export type {
  TableSortDirection,
  TableSortState,
  TableSortValue,
} from '../composites/table-sort'

/** What a column becomes on a phone — the vocabulary of the admin `DataColumn`. */
export type TableMobileRole = 'primary' | 'keep' | 'detail' | 'sheet' | 'hidden'

export interface TableColumn<Row> {
  /** Stable id; the key of {@link TableSortState.columnKey}. */
  readonly id: string
  /** Translation key the host resolves; platform-neutral. */
  readonly labelKey?: string
  /** Shown when the host has no translation for `labelKey`. */
  readonly label: string
  /** The value this row contributes to the column, for sort. `null` sorts last. */
  readonly value: (row: Row) => TableSortValue
  /**
   * The phone role. Required: a column that says nothing is a column nobody
   * thought about on a phone. Exactly one `primary` names the row (it is also the
   * name the sort tie-break uses).
   */
  readonly mobile: TableMobileRole
  /**
   * Plain text this row contributes to the column (phone second line, tie-break
   * name). Absent = `String(value(row))`, or empty for a `null` value.
   */
  readonly text?: (row: Row) => string | null
  /** Absent or false: the column cannot be sorted. */
  readonly sortable?: boolean
  /** Ascending comparison of two rows; overrides `value` ordering. */
  readonly compare?: (a: Row, b: Row) => number
}

export interface TableSearchField<Row> {
  readonly id: string
  /** The text one row contributes to the search for this field. */
  readonly text: (row: Row) => string
}

interface TableFilterBase {
  readonly id: string
  readonly labelKey?: string
  readonly label: string
}

/** Chip filter over the values a row carries. OR inside a filter, AND across filters. */
export interface TableEnumFilter<Row> extends TableFilterBase {
  readonly kind: 'enum'
  readonly values: (row: Row) => readonly string[]
  /** Given options; absent = derived from the rows, most common first. */
  readonly options?: readonly string[]
}

/** Yes/no filter; its options are the strings `'true'` and `'false'`. */
export interface TableBooleanFilter<Row> extends TableFilterBase {
  readonly kind: 'boolean'
  readonly test: (row: Row) => boolean
}

export type TableFilter<Row> = TableEnumFilter<Row> | TableBooleanFilter<Row>

export interface TableDefinition<Row> {
  readonly columns: readonly TableColumn<Row>[]
  readonly searchFields?: readonly TableSearchField<Row>[]
  readonly filters?: readonly TableFilter<Row>[]
  readonly defaultSort?: TableSortState
  /**
   * A stable unique key per row. A sort breaks ties by the `primary` column's text,
   * then by this key when it is set, so rows never swap places when only a field they tie on
   * changes. Without it, ties on the primary text keep their incoming order.
   */
  readonly rowKey?: (row: Row) => string
}

/** Selected values per filter id. Absent or empty = the filter does not apply. */
export type TableFilterSelection = Readonly<Record<string, readonly string[]>>

export interface TableState {
  readonly search: string
  readonly filters: TableFilterSelection
  readonly sort: TableSortState | null
  /** 0-based; clamped when derived. */
  readonly page: number
}

export interface TableFilterOption {
  readonly value: string
  /** How many of ALL the rows carry it. */
  readonly count: number
  readonly selected: boolean
}

export interface TableFilterModel {
  readonly id: string
  readonly labelKey?: string
  readonly label: string
  readonly options: readonly TableFilterOption[]
}

export interface TablePageModel {
  readonly page: number
  readonly pageCount: number
  readonly pageSize: number
  readonly from: number
  readonly to: number
}

export interface TableModel<Row> {
  /** Rows to render: filtered, sorted, and paged when a page size is given. */
  readonly rows: readonly Row[]
  readonly totalCount: number
  /** Rows surviving search and filters, before paging. */
  readonly filteredCount: number
  readonly filters: readonly TableFilterModel[]
  readonly filtersActive: boolean
  readonly page: TablePageModel | null
}
