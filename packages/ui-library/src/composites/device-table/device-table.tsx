/**
 * DeviceTable — the ONE list of registry devices (planning#874).
 *
 * `DataTable` + `DataTableFilterBar` + `useDataTableFilter` + DataTable
 * selection, with the shared device cells (icon + name link, status, type,
 * role, integration). Every device list converges here so they all navigate
 * the same way:
 *
 *  - a row click goes to `devicePath(id)` through `onNavigate` (or to
 *    `rowTarget(row)` when a list owns its own detail, or nowhere with
 *    `navigation="none"`);
 *  - the name is a real `<a href={devicePath(id)}>` — middle-click works — and
 *    its click never reaches the row handler;
 *  - the selection checkbox never navigates;
 *  - filters read Type, Role, Integration in that order, as menus;
 *  - "select all" acts on every FILTERED row, not just the page on screen.
 */
import { devicePath } from '@dominevo/types'
import { useMemo, type JSX, type ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { DataTable, type DataColumn } from '../data-table'
import { DataTableFilterBar, type DataTableFilterBarGroup } from '../data-table-filter-bar'
import type { DataTableFilterState } from '../data-table-filter'
import { deviceRoleLabel, deviceTypeLabel } from '../device-meta'
import { useDataTableFilter, type DataTableFilterControl } from '../use-data-table-filter'
import {
  DEFAULT_DEVICE_TABLE_COLUMNS,
  deviceTableColumn,
  type DeviceTableColumnId,
  type DeviceTableIntegration,
  type DeviceTableRow,
} from './device-table-cells'
import { filteredSelectionState, selectFiltered, deselectFiltered } from './device-table-selection'
import { Button } from '../../primitives/button'
import {
  effectivePageSize,
  usePersistedPageSize,
  type PersistedPageSizeConfig,
} from '../../hooks/use-persisted-page-size'
import { PageSizeSelect } from '../device-list/page-size-select'

/** A preset column by id, or a caller's own column (the render-prop API). */
export type DeviceTableColumnSpec<T extends DeviceTableRow> = DeviceTableColumnId | DataColumn<T>

export const DEVICE_TABLE_TYPE_GROUP = 'type'
export const DEVICE_TABLE_ROLE_GROUP = 'role'
export const DEVICE_TABLE_INTEGRATION_GROUP = 'integration'
const NO_ROLE = '__no-role'
const NO_INTEGRATION = '__no-integration'

export interface DeviceTableSelectionProp {
  readonly selected: ReadonlySet<string>
  readonly onChange: (next: ReadonlySet<string>) => void
  /** Accessible name of a row's checkbox. Default: "Select <name>". */
  readonly rowLabel?: (row: DeviceTableRow) => string
}

export interface DeviceTableFilterProp {
  /** Caller-owned filter state (a URL query), else the table keeps its own. */
  readonly control?: DataTableFilterControl
  readonly initialState?: DataTableFilterState
  /** Further controls in the filter bar (a view switch). */
  readonly trailing?: ReactNode
}

export interface DeviceTableProps<T extends DeviceTableRow> {
  readonly rows: readonly T[]
  /** Preset ids and/or custom columns, in order. Default: name, status, type, role, integration. */
  readonly columns?: readonly DeviceTableColumnSpec<T>[]
  /**
   * `device` (default): a row click opens `devicePath(id)`. `none`: the row is
   * inert (deleted devices); the name is still a link only when `linkNames`.
   */
  readonly navigation?: 'device' | 'none'
  /** Override where a row click goes (an archive page, an in-addon detail). */
  readonly rowTarget?: (row: T) => void
  /** The host router's navigate, called with a path. Without it a row click follows the name link's href (a full page navigation), so a row is never dead. */
  readonly onNavigate?: (path: string) => void
  /** The name as a link. Default: true when `navigation` is `device`. */
  readonly linkNames?: boolean
  readonly selection?: DeviceTableSelectionProp
  /** The integration a row belongs to; enables the Integration column and facet. */
  readonly integrationOf?: (row: T) => DeviceTableIntegration | null
  /** Extra search text per row (a parent's name, an id). */
  readonly extraSearchText?: (row: T) => readonly string[]
  /** Hide the filter bar entirely (a tiny list). */
  readonly filterable?: boolean
  readonly filter?: DeviceTableFilterProp
  /** Beside the name (a badge, a hint). */
  readonly renderNameExtra?: (row: T) => ReactNode
  readonly pageSize?: number
  /** A per-viewer "Per page" choice (remembered under `storageKey`); replaces `pageSize`. */
  readonly pageSizeSelector?: PersistedPageSizeConfig
  readonly emptyMessage?: string
  readonly maxBodyHeight?: string
  readonly rowClassName?: (row: T) => string | undefined
  /** Accessible name of the table's search box ("Search devices"). */
  readonly searchLabel?: string
  readonly testId?: string
}

function rowKeyOf(row: DeviceTableRow): string {
  return String(row.id)
}

/** The fallback for a row click when the host passes no router: follow the href. */
function navigateToPath(path: string): void {
  window.location.assign(path)
}

export function DeviceTable<T extends DeviceTableRow>({
  rows,
  columns = DEFAULT_DEVICE_TABLE_COLUMNS,
  navigation = 'device',
  rowTarget,
  onNavigate,
  linkNames,
  selection,
  integrationOf,
  extraSearchText,
  filterable = true,
  filter,
  renderNameExtra,
  pageSize,
  pageSizeSelector,
  emptyMessage,
  maxBodyHeight,
  rowClassName,
  searchLabel,
  testId,
}: DeviceTableProps<T>): JSX.Element {
  const t = useUiText()
  const navigates = navigation === 'device'
  const linked = linkNames ?? navigates

  const filterState = useDataTableFilter<T>(
    rows,
    {
      searchText: (row) => [
        row.name,
        deviceTypeLabel(row.type, t),
        ...(row.role ? [deviceRoleLabel(row.role, t)] : []),
        ...(integrationOf?.(row)?.label ? [integrationOf(row)?.label ?? ''] : []),
        ...(extraSearchText?.(row) ?? []),
      ],
      // Group order IS render order: Type, then Role, then Integration.
      facetGroups: [
        { id: DEVICE_TABLE_TYPE_GROUP, value: (row) => row.type },
        { id: DEVICE_TABLE_ROLE_GROUP, value: (row) => row.role || NO_ROLE },
        ...(integrationOf === undefined
          ? []
          : [
              {
                id: DEVICE_TABLE_INTEGRATION_GROUP,
                value: (row: T) => integrationOf(row)?.id ?? NO_INTEGRATION,
              },
            ]),
      ],
    },
    filter?.initialState,
    filter?.control,
  )

  const integrationLabels = useMemo(() => {
    const map = new Map<string, string>()
    if (integrationOf !== undefined) {
      for (const row of rows) {
        const found = integrationOf(row)
        if (found !== null) map.set(found.id, found.label)
      }
    }
    return map
  }, [rows, integrationOf])

  const headers: Readonly<Record<DeviceTableColumnId, string>> = {
    name: t('uiLibrary.deviceTable.name', 'Name'),
    status: t('uiLibrary.deviceTable.status', 'Status'),
    type: t('uiLibrary.deviceTable.type', 'Type'),
    role: t('uiLibrary.deviceTable.role', 'Role'),
    integration: t('uiLibrary.deviceTable.integration', 'Integration'),
  }

  const resolvedColumns = columns.map((spec) =>
    typeof spec === 'string'
      ? deviceTableColumn<T>(spec, headers, {
          navigate: navigates ? onNavigate : undefined,
          linkNames: linked,
          integrationOf,
          renderNameExtra,
        })
      : spec,
  )

  const groupLabels: Readonly<Record<string, (value: string) => string>> = {
    [DEVICE_TABLE_TYPE_GROUP]: (value) => deviceTypeLabel(value, t),
    [DEVICE_TABLE_ROLE_GROUP]: (value) =>
      value === NO_ROLE ? t('uiLibrary.deviceTable.noRole', 'No role') : deviceRoleLabel(value, t),
    [DEVICE_TABLE_INTEGRATION_GROUP]: (value) =>
      value === NO_INTEGRATION
        ? t('uiLibrary.deviceTable.noIntegration', 'No integration')
        : (integrationLabels.get(value) ?? value),
  }
  const groupCaption: Readonly<Record<string, string>> = {
    [DEVICE_TABLE_TYPE_GROUP]: headers.type,
    [DEVICE_TABLE_ROLE_GROUP]: headers.role,
    [DEVICE_TABLE_INTEGRATION_GROUP]: headers.integration,
  }
  const barGroups: readonly DataTableFilterBarGroup[] = filterState.groups.map((group) => ({
    id: group.id,
    label: groupCaption[group.id] ?? group.id,
    facets: group.facets,
    selected: group.selected,
    facetLabel: groupLabels[group.id] ?? ((value: string): string => value),
    display: 'menu',
  }))

  const [chosenSize, setChosenSize] = usePersistedPageSize(
    pageSizeSelector ?? { storageKey: null, options: [pageSize ?? 0], defaultSize: pageSize ?? 0 },
  )
  const tablePageSize =
    pageSizeSelector === undefined
      ? pageSize
      : effectivePageSize(chosenSize, filterState.rows.length)

  const filteredKeys = filterState.rows.map(rowKeyOf)
  const selectedFiltered = selection
    ? filteredSelectionState(selection.selected, filteredKeys)
    : null

  const onRowClick =
    navigates || rowTarget !== undefined
      ? (row: T): void => {
          if (rowTarget !== undefined) rowTarget(row)
          else (onNavigate ?? navigateToPath)(devicePath(row.id))
        }
      : undefined

  const selectionColumnProp =
    selection === undefined
      ? undefined
      : {
          selected: selection.selected,
          onChange: selection.onChange,
          rowLabel: (row: T): string =>
            selection.rowLabel?.(row) ??
            t('uiLibrary.deviceTable.selectRow', 'Select {{name}}', { name: row.name }),
          pageLabel: t('uiLibrary.deviceTable.selectPage', 'Select the devices on this page'),
        }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      {filterable && (
        <DataTableFilterBar
          state={filterState.state}
          facets={filterState.facets}
          labels={{
            searchPlaceholder: t('uiLibrary.deviceTable.search', 'Search devices'),
            searchLabel: searchLabel ?? t('uiLibrary.deviceTable.search', 'Search devices'),
            facetsLabel: t('uiLibrary.deviceTable.filters', 'Device filters'),
            clearLabel: t('uiLibrary.deviceTable.clear', 'Clear filters'),
          }}
          onSearch={filterState.setSearch}
          onToggleFacet={filterState.toggleFacet}
          onClear={filterState.clear}
          groups={barGroups}
          onToggleGroupFacet={filterState.toggleGroupFacet}
          trailing={filter?.trailing}
        />
      )}
      {selection !== undefined && selectedFiltered !== null && filteredKeys.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-foreground-muted">
          <span>
            {t('uiLibrary.deviceTable.selectedOfShown', '{{selected}} of {{shown}} selected', {
              selected: selectedFiltered.selectedCount,
              shown: filteredKeys.length,
            })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={selectedFiltered.all}
            onClick={() => selection.onChange(selectFiltered(selection.selected, filteredKeys))}
          >
            {t('uiLibrary.deviceTable.selectAllShown', 'Select all {{count}}', {
              count: filteredKeys.length,
            })}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={selectedFiltered.selectedCount === 0}
            onClick={() => selection.onChange(deselectFiltered(selection.selected, filteredKeys))}
          >
            {t('uiLibrary.deviceTable.deselectShown', 'Deselect shown')}
          </Button>
        </div>
      )}
      <DataTable<T>
        columns={resolvedColumns}
        rows={filterState.rows}
        rowKey={rowKeyOf}
        {...(onRowClick !== undefined ? { onRowClick } : {})}
        {...(selectionColumnProp !== undefined ? { selection: selectionColumnProp } : {})}
        {...(tablePageSize !== undefined && tablePageSize > 0 ? { pageSize: tablePageSize } : {})}
        {...(emptyMessage !== undefined ? { emptyMessage } : {})}
        {...(maxBodyHeight !== undefined ? { maxBodyHeight } : {})}
        {...(rowClassName !== undefined ? { rowClassName } : {})}
      />
      {pageSizeSelector !== undefined && (
        <div className="flex justify-end text-[11px] text-foreground-muted">
          <PageSizeSelect
            value={chosenSize}
            options={pageSizeSelector.options}
            onChange={setChosenSize}
            ariaLabel={t('uiLibrary.deviceTable.perPage', 'Rows per page')}
          />
        </div>
      )}
    </div>
  )
}
