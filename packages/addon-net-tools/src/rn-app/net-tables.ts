/**
 * net-tables — the four lists of the app (hosts, files, sign-ins, confirmed host keys) as headless table
 * definitions the kit's `DataList` draws, plus the plain display columns built from them. Pure: no React,
 * no host module. What a row offers (open, menu) stays with the screen; this is what a row SAYS.
 */
import type { KitColumn } from '@dominevo/viewer-kit'
import type { TableDefinition, TableSortState } from '@dominevo/ui-library/headless'
import { DEFAULT_FILE_SORT, FILE_SORT_KEYS, sortFiles, type FileSort } from '../shared/file-view.js'
import { shortFingerprint, type FileRow, type HostRow } from './net-model.js'
import {
  NET_HOST_SYSTEMS,
  type NetHostSystem,
  type NetIdentityRow,
  type NetKnownHostRow,
} from './net-schemas.js'

/**
 * The kit draws a display column with neither `cell` nor `text` as an EMPTY cell in the wide layout, and it
 * reads the display `columns` the screen passes, never the headless definition: each plain column takes its
 * text from the definition's column of the same id, the one place that says what the column shows.
 */
export function definitionText<Row>(
  definition: TableDefinition<Row>,
  columnId: string,
): (row: Row) => string | null {
  const column = definition.columns.find((c) => c.id === columnId)
  return (row) => {
    if (column === undefined) return null
    if (column.text !== undefined) return column.text(row)
    const value = column.value?.(row)
    return value === null || value === undefined ? null : String(value)
  }
}

export function plainColumn<Row>(
  definition: TableDefinition<Row>,
  id: string,
  label: string,
  mobile: KitColumn<Row>['mobile'],
  width: number | 'flex',
): KitColumn<Row> {
  return { id, label, mobile, width, text: definitionText(definition, id) }
}

// ── Hosts ───────────────────────────────────────────────────────────────────

export const HOST_FILTER_SYSTEM = 'system'
export const HOST_FILTER_KEY = 'key'
export const HOST_DEFAULT_SORT: TableSortState = { columnKey: 'label', dir: 'asc' }

export interface HostTableLabels {
  readonly label: string
  readonly address: string
  readonly system: string
  readonly reach: string
  readonly offers: string
  readonly key: string
  readonly filterSystem: string
  readonly filterKey: string
  readonly systemName: (system: NetHostSystem) => string
  readonly keyName: (row: HostRow) => string
}

export function buildHostTable(labels: HostTableLabels): TableDefinition<HostRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: HOST_DEFAULT_SORT,
    searchFields: [
      { id: 'label', text: (row) => row.label },
      { id: 'address', text: (row) => row.address },
      { id: 'group', text: (row) => row.group },
    ],
    columns: [
      {
        id: 'label',
        label: labels.label,
        mobile: 'primary',
        sortable: true,
        text: (r) => r.label,
        value: (r) => r.label.toLowerCase(),
      },
      {
        id: 'address',
        label: labels.address,
        mobile: 'detail',
        sortable: true,
        text: (r) => r.address,
        value: (r) => r.address.toLowerCase(),
      },
      {
        id: 'system',
        label: labels.system,
        mobile: 'detail',
        sortable: true,
        text: (r) => labels.systemName(r.system),
        value: (r) => labels.systemName(r.system).toLowerCase(),
      },
      {
        id: 'reach',
        label: labels.reach,
        mobile: 'hidden',
        sortable: true,
        text: (r) => r.reachName,
        value: (r) => r.reachName.toLowerCase(),
      },
      {
        id: 'offers',
        label: labels.offers,
        mobile: 'hidden',
        sortable: false,
        text: (r) => (r.offers === '' ? null : r.offers),
        value: (r) => r.offers,
      },
      {
        id: 'key',
        label: labels.key,
        mobile: 'hidden',
        sortable: true,
        text: (r) => labels.keyName(r),
        value: (r) => (r.keyState === 'pinned' ? 0 : 1),
      },
    ],
    filters: [
      {
        id: HOST_FILTER_SYSTEM,
        kind: 'enum',
        label: labels.filterSystem,
        values: (r) => [r.system],
        options: [...NET_HOST_SYSTEMS],
      },
      {
        id: HOST_FILTER_KEY,
        kind: 'boolean',
        label: labels.filterKey,
        test: (r) => r.keyState === 'pinned',
      },
    ],
  }
}

// ── Files ───────────────────────────────────────────────────────────────────

export const FILE_DEFAULT_SORT: TableSortState = { columnKey: 'name', dir: 'asc' }

export interface FileTableLabels {
  readonly name: string
  readonly size: string
  readonly modified: string
  readonly sizeText: (row: FileRow) => string | null
  readonly whenText: (row: FileRow) => string | null
}

/** A table sort state as the file model's sort; any other column reads as the default (name, ascending). */
export function fileSortOf(sort: TableSortState | null): FileSort {
  const key = FILE_SORT_KEYS.find((k) => k === sort?.columnKey)
  return sort === null || key === undefined ? DEFAULT_FILE_SORT : { key, dir: sort.dir }
}

/**
 * The rows as the screen shows them. The headless table applies the direction to the whole comparison, so
 * a descending column would put folders LAST; the folders-first rule is applied here, after it, for every
 * column and both directions.
 */
export function orderedFileRows(
  rows: readonly FileRow[],
  sort: TableSortState | null,
): readonly FileRow[] {
  return sortFiles(rows, fileSortOf(sort))
}

export function buildFileTable(labels: FileTableLabels): TableDefinition<FileRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: FILE_DEFAULT_SORT,
    searchFields: [{ id: 'name', text: (row) => row.name }],
    columns: [
      {
        id: 'name',
        label: labels.name,
        mobile: 'primary',
        sortable: true,
        text: (r) => r.name,
        value: (r) => r.name.toLowerCase(),
      },
      {
        id: 'size',
        label: labels.size,
        mobile: 'detail',
        sortable: true,
        text: labels.sizeText,
        value: (r) => r.size ?? -1,
      },
      {
        id: 'modified',
        label: labels.modified,
        mobile: 'detail',
        sortable: true,
        text: labels.whenText,
        value: (r) => r.modifiedAt ?? -1,
      },
    ],
    filters: [],
  }
}

// ── Sign-ins and confirmed keys ─────────────────────────────────────────────

export interface IdentityTableLabels {
  readonly label: string
  readonly username: string
  readonly method: string
  readonly methodName: (method: NetIdentityRow['method']) => string
}

export function buildIdentityTable(labels: IdentityTableLabels): TableDefinition<NetIdentityRow> {
  return {
    rowKey: (row) => row.id,
    defaultSort: { columnKey: 'label', dir: 'asc' },
    searchFields: [
      { id: 'label', text: (r) => r.label },
      { id: 'username', text: (r) => r.username },
    ],
    columns: [
      {
        id: 'label',
        label: labels.label,
        mobile: 'primary',
        sortable: true,
        text: (r) => r.label,
        value: (r) => r.label.toLowerCase(),
      },
      {
        id: 'username',
        label: labels.username,
        mobile: 'detail',
        sortable: true,
        text: (r) => r.username,
        value: (r) => r.username.toLowerCase(),
      },
      {
        id: 'method',
        label: labels.method,
        mobile: 'detail',
        sortable: true,
        text: (r) => labels.methodName(r.method),
        value: (r) => r.method,
      },
    ],
    filters: [],
  }
}

export interface KnownHostRow {
  readonly key: string
  readonly known: NetKnownHostRow
  readonly hostLabel: string
}

export function buildKnownHostRows(
  known: readonly NetKnownHostRow[],
  labelOf: (hostId: string) => string,
): readonly KnownHostRow[] {
  return known.map((k) => ({
    key: `${k.hostId}:${String(k.port)}`,
    known: k,
    hostLabel: labelOf(k.hostId),
  }))
}

export interface KnownHostTableLabels {
  readonly host: string
  readonly address: string
  readonly key: string
}

export function buildKnownHostTable(labels: KnownHostTableLabels): TableDefinition<KnownHostRow> {
  return {
    rowKey: (row) => row.key,
    defaultSort: { columnKey: 'host', dir: 'asc' },
    searchFields: [
      { id: 'host', text: (r) => r.hostLabel },
      { id: 'address', text: (r) => r.known.address },
    ],
    columns: [
      {
        id: 'host',
        label: labels.host,
        mobile: 'primary',
        sortable: true,
        text: (r) => r.hostLabel,
        value: (r) => r.hostLabel.toLowerCase(),
      },
      {
        id: 'address',
        label: labels.address,
        mobile: 'detail',
        sortable: true,
        text: (r) => `${r.known.address}:${String(r.known.port)}`,
        value: (r) => r.known.address,
      },
      {
        id: 'key',
        label: labels.key,
        mobile: 'detail',
        sortable: false,
        text: (r) => `${r.known.hostKey.keyType} · ${shortFingerprint(r.known.hostKey.sha256)}`,
        value: (r) => r.known.hostKey.sha256,
      },
    ],
    filters: [],
  }
}
