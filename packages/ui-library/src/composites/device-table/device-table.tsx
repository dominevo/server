/**
 * DeviceTable — the ONE list of registry devices (planning#874).
 *
 * `DataTable` + `DataTableFilterBar` + `useDataTableFilter` + DataTable
 * selection, with the shared device cells (icon + name link, status, type,
 * role, integration). Every device list converges here so they all navigate
 * the same way:
 *
 *  - the NAME is the link to the device page: a real `<a href={devicePath(id)}>`
 *    (middle-click works), handed to `onNavigate` on a plain click. A row click
 *    is never navigation — it does nothing, selects the row (`rowClick="select"`)
 *    or runs the list's own handler (`rowClick={fn}`);
 *  - the selection checkbox never navigates;
 *  - filters read Type, Role, Integration in that order, as menus;
 *  - "select all" acts on every FILTERED row, not just the page on screen.
 *
 * Options a device list may add (all generic):
 *  - `tree`: accessory rows under their container (`renderExpanded`). A search
 *    narrows and never opens a row, sort and paging act on the top level only,
 *    an accessory whose container was filtered out is promoted to a top-level
 *    row, and a container filters as its primary child's type (`typeOf`);
 *  - `tags`: the Tags filter + menu, tag-name search and the flat | by-tag view;
 *  - `hideFacetGroups`: a facet a parent context already fixed;
 *  - `rowState` / a column's `table.destructive` for a delete with a loader.
 */
import type { LucideIcon } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { RowOperationState } from '../../hooks/use-row-operations'
import {
  effectivePageSize,
  usePersistedPageSize,
  type PersistedPageSizeConfig,
} from '../../hooks/use-persisted-page-size'
import { Button } from '../../primitives/button'
import { DataTable, type DataColumn } from '../data-table'
import type { DataTableFilterState } from '../data-table-filter'
import { DataTableFilterBar, type DataTableFilterBarGroup } from '../data-table-filter-bar'
import {
  deviceRoleLabel,
  deviceRoleMetaOf,
  deviceTypeLabel,
  deviceTypeMetaOf,
} from '../device-meta'
import { PageSizeSelect } from '../page-size-select'
import type { TableSortState } from '../table-sort'
import { TagFilterMenu } from '../tags/tag-filter-bar'
import {
  filterByTags,
  groupByTag,
  readTagViewMode,
  tagsInRows,
  tagViewStorageKey,
  writeTagViewMode,
  type TagViewMode,
} from '../tags/tag-model'
import { TagChip } from '../tags/tag-chip'
import { useTagRegistry } from '../tags/use-tag-registry'
import { useDataTableFilter, type DataTableFilterControl } from '../use-data-table-filter'
import {
  DEFAULT_DEVICE_TABLE_COLUMNS,
  deviceTableColumn,
  type DeviceTableColumnId,
  type DeviceTableIntegration,
  type DeviceTableRow,
} from './device-table-cells'
import { filteredSelectionState, selectFiltered, deselectFiltered } from './device-table-selection'
import { groupTopLevelAndAccessories } from './group'

/** What a tree-aware column reads: the row's accessories and the open state. */
export interface DeviceTableTreeApi<T> {
  readonly childrenOf: (row: T) => readonly T[]
  /** The row's container among the rows the filter kept (an indent reads its type). */
  readonly parentOf: (row: T) => T | undefined
  readonly isOpen: (row: T) => boolean
  readonly toggle: (row: T) => void
}

const NO_CHILDREN: readonly never[] = []
function flatTree<T>(): DeviceTableTreeApi<T> {
  return {
    childrenOf: () => NO_CHILDREN,
    parentOf: () => undefined,
    isOpen: () => false,
    toggle: () => undefined,
  }
}

/** A preset column by id, a caller's own column, or one built from the tree state. */
export type DeviceTableColumnSpec<T extends DeviceTableRow> =
  | DeviceTableColumnId
  | DataColumn<T>
  | ((tree: DeviceTableTreeApi<T>) => DataColumn<T>)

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

/** Accessory rows under their container. */
export interface DeviceTableTreeProp<T extends DeviceTableRow> {
  /** The detail under an open row: its accessories, already grouped and filtered. */
  readonly renderChildren: (parent: T, children: readonly T[]) => ReactNode
  /**
   * The type a row FILTERS as, given the children it has among ALL rows: a
   * container reads as its primary child (a `vacuum`), not the structural
   * `container`. Default: the row's own type.
   */
  readonly typeOf?: (row: T, children: readonly T[] | undefined) => string
}

/** The Tags filter and menu, tag-name search and the flat | by-tag view. */
export interface DeviceTableTagsProp<T extends DeviceTableRow> {
  /** Names the remembered flat | by-tag view (`devices`, `integrations:nested`). */
  readonly section: string
  /** Stable (memoised): it keys the filter's memos. */
  readonly getTags: (row: T) => readonly string[] | undefined
}

export interface DeviceTableProps<T extends DeviceTableRow> {
  readonly rows: readonly T[]
  /** Preset ids and/or custom columns, in order. Default: name, status, type, role, integration. */
  readonly columns?: readonly DeviceTableColumnSpec<T>[]
  /**
   * `device` (default): the name is a link to `devicePath(id)`. `none`: no link
   * (deleted devices) unless `linkNames`. A row click is never navigation.
   */
  readonly navigation?: 'device' | 'none'
  /**
   * What a click on the row body does. `none` (default): nothing — the name is
   * the link. `select`: toggles the row's selection (needs `selection`). A
   * function: the list's own handler (an in-addon detail).
   */
  readonly rowClick?: 'none' | 'select' | ((row: T) => void)
  /** The host router's navigate, called with a path. Without it a plain click on the name follows its href. */
  readonly onNavigate?: (path: string) => void
  /** The name as a link. Default: true when `navigation` is `device`. */
  readonly linkNames?: boolean
  readonly selection?: DeviceTableSelectionProp
  /** The integration a row belongs to; enables the Integration facet. */
  readonly integrationOf?: (row: T) => DeviceTableIntegration | null
  /**
   * The top-level rows the table draws right now (current page of every
   * table, after filter and sort); `[]` while none are mounted.
   */
  readonly onVisibleRowsChange?: (rows: readonly T[]) => void
  /** Extra search text per row (a parent's name, an id). */
  readonly extraSearchText?: (row: T) => readonly string[]
  /** Hide the filter bar entirely (a tiny list). */
  readonly filterable?: boolean
  readonly filter?: DeviceTableFilterProp
  /** Facet groups a parent context already fixed (`['integration']`). */
  readonly hideFacetGroups?: readonly string[]
  readonly tree?: DeviceTableTreeProp<T>
  readonly tags?: DeviceTableTagsProp<T>
  /** Beside the name (a badge, a hint). */
  readonly renderNameExtra?: (row: T) => ReactNode
  /** What the name reads as (a resolved device label); the link and its title stay the row's. */
  readonly renderName?: (row: T) => ReactNode
  readonly pageSize?: number
  /** A per-viewer "Per page" choice (remembered under `storageKey`); replaces `pageSize`. */
  readonly pageSizeSelector?: PersistedPageSizeConfig
  readonly emptyMessage?: string
  /** What an empty answer reads while a filter narrows it. Default: "No devices match the current filters". */
  readonly noMatchMessage?: string
  readonly maxBodyHeight?: string
  /** `false`: no frame of its own (a table inside a card). Default: framed. */
  readonly bordered?: boolean
  /** The name column's header (`Camera` where every row is one). Default: Name. */
  readonly nameHeader?: string
  readonly rowClassName?: (row: T) => string | undefined
  /** The order before the operator sorts (a column `key`, e.g. `name`). Default: the rows' own order. */
  readonly defaultSort?: TableSortState
  /** A removal (or other operation) in flight on a row. */
  readonly rowState?: (row: T) => RowOperationState | undefined
  /** Accessible name of the table's search box ("Search devices"). */
  readonly searchLabel?: string
  readonly searchPlaceholder?: string
  /** A search is for the list's own words (`Search by name, stableId or tag`). */
  readonly testId?: string
}

function rowKeyOf(row: DeviceTableRow): string {
  return String(row.id)
}

interface DeviceTableBodyProps<T extends DeviceTableRow> extends DeviceTableProps<T> {
  /** By-tag view: the rows are laid out one table per tag. */
  readonly tagGrouping: DeviceTableTagsProp<T> | null
}

export function DeviceTable<T extends DeviceTableRow>(props: DeviceTableProps<T>): JSX.Element {
  if (props.tags === undefined) return <DeviceTableBody {...props} tagGrouping={null} />
  return <TaggedDeviceTable {...props} tags={props.tags} />
}

/**
 * The tag layer: the Tags menu filters the rows BEFORE the table's own filter
 * (an any-of filter over the tags), the search also matches tag names, and the
 * flat | by-tag view is remembered per section. Not URL state: a tag is the
 * operator's own label, not a link anyone shares.
 */
function TaggedDeviceTable<T extends DeviceTableRow>(
  props: DeviceTableProps<T> & { readonly tags: DeviceTableTagsProp<T> },
): JSX.Element {
  const { rows, tags, extraSearchText, filter } = props
  const registry = useTagRegistry()
  const [selectedTags, setSelectedTags] = useState<readonly string[]>([])
  const viewKey = tagViewStorageKey(tags.section)
  const [mode, setModeState] = useState<TagViewMode>(() => readTagViewMode(viewKey))
  const setMode = (next: TagViewMode): void => {
    setModeState(next)
    writeTagViewMode(viewKey, next)
  }
  const { getTags } = tags
  const tagCounts = useMemo(() => tagsInRows(rows, getTags), [rows, getTags])
  const taggedRows = useMemo(
    () => filterByTags(rows, getTags, selectedTags),
    [rows, getTags, selectedTags],
  )
  const searchTexts = useCallback(
    (row: T): readonly string[] => [...(extraSearchText?.(row) ?? []), ...(getTags(row) ?? [])],
    [extraSearchText, getTags],
  )
  const trailing = (
    <>
      <TagFilterMenu
        tags={tagCounts}
        selected={selectedTags}
        onSelectedChange={setSelectedTags}
        mode={mode}
        onModeChange={setMode}
        registry={registry}
      />
      {filter?.trailing}
    </>
  )
  return (
    <DeviceTableBody
      {...props}
      rows={taggedRows}
      extraSearchText={searchTexts}
      filter={{ ...filter, trailing }}
      tagGrouping={mode === 'grouped' && tagCounts.length > 0 ? tags : null}
    />
  )
}

function childrenByParent<T extends DeviceTableRow>(rows: readonly T[]): ReadonlyMap<number, T[]> {
  const map = new Map<number, T[]>()
  for (const row of rows) {
    if (row.parentDeviceId === null || row.parentDeviceId === undefined) continue
    const list = map.get(row.parentDeviceId)
    if (list) list.push(row)
    else map.set(row.parentDeviceId, [row])
  }
  return map
}

function DeviceTableBody<T extends DeviceTableRow>({
  rows,
  columns = DEFAULT_DEVICE_TABLE_COLUMNS,
  navigation = 'device',
  rowClick = 'none',
  onNavigate,
  linkNames,
  selection,
  integrationOf,
  onVisibleRowsChange,
  extraSearchText,
  filterable = true,
  filter,
  hideFacetGroups,
  tree,
  tagGrouping,
  renderNameExtra,
  renderName,
  pageSize,
  pageSizeSelector,
  emptyMessage,
  noMatchMessage,
  maxBodyHeight,
  bordered,
  nameHeader,
  rowClassName,
  defaultSort,
  rowState,
  searchLabel,
  searchPlaceholder,
  testId,
}: DeviceTableBodyProps<T>): JSX.Element {
  const t = useUiText()
  const linked = linkNames ?? navigation === 'device'

  // Children among ALL rows: a container's effective type is read off them.
  const allChildren = useMemo(
    () => (tree === undefined ? null : childrenByParent(rows)),
    [rows, tree],
  )
  const typeOf = tree?.typeOf
  const typeValue = useCallback(
    (row: T): string => (typeOf === undefined ? row.type : typeOf(row, allChildren?.get(row.id))),
    [typeOf, allChildren],
  )

  const filterState = useDataTableFilter<T>(
    rows,
    {
      searchText: (row) => [
        row.name,
        deviceTypeLabel(typeValue(row), t),
        ...(row.role ? [deviceRoleLabel(row.role, t)] : []),
        ...(integrationOf?.(row)?.label ? [integrationOf(row)?.label ?? ''] : []),
        ...(extraSearchText?.(row) ?? []),
      ],
      // Group order IS render order: Type, then Role, then Integration.
      facetGroups: [
        { id: DEVICE_TABLE_TYPE_GROUP, value: typeValue },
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

  // A tree lists top-level rows only; the accessories hang under them. A search
  // NARROWS this set and never opens a row: only the chevron writes `open`.
  const grouped = useMemo(
    () => (tree === undefined ? null : groupTopLevelAndAccessories(filterState.rows)),
    [tree, filterState.rows],
  )
  const topRows: readonly T[] = grouped === null ? filterState.rows : grouped.topLevel
  const keptById = useMemo(
    () => new Map(filterState.rows.map((row) => [row.id, row])),
    [filterState.rows],
  )
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  const treeApi = useMemo<DeviceTableTreeApi<T>>(
    () =>
      grouped === null
        ? flatTree<T>()
        : {
            childrenOf: (row) => grouped.accessoriesByParent.get(row.id) ?? NO_CHILDREN,
            parentOf: (row) =>
              row.parentDeviceId === null || row.parentDeviceId === undefined
                ? undefined
                : keptById.get(row.parentDeviceId),
            isOpen: (row) => open.has(row.id),
            toggle: (row) =>
              setOpen((prev) => {
                const next = new Set(prev)
                if (next.has(row.id)) next.delete(row.id)
                else next.add(row.id)
                return next
              }),
          },
    [grouped, open, keptById],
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
    name: nameHeader ?? t('uiLibrary.deviceTable.name', 'Name'),
    status: t('uiLibrary.deviceTable.status', 'Status'),
    type: t('uiLibrary.deviceTable.type', 'Type'),
    role: t('uiLibrary.deviceTable.role', 'Role'),
    integration: t('uiLibrary.deviceTable.integration', 'Integration'),
  }

  const resolvedColumns = columns.map((spec) =>
    typeof spec === 'string'
      ? deviceTableColumn<T>(spec, headers, {
          navigate: navigation === 'device' ? onNavigate : undefined,
          linkNames: linked,
          integrationOf,
          renderNameExtra,
          renderName,
        })
      : typeof spec === 'function'
        ? spec(treeApi)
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
  // The glyph the catalogue gives a type or a role, drawn beside its filter option.
  const groupIcons: Readonly<Record<string, (value: string) => LucideIcon | undefined>> = {
    [DEVICE_TABLE_TYPE_GROUP]: (value) => deviceTypeMetaOf(value, t).icon,
    [DEVICE_TABLE_ROLE_GROUP]: (value) =>
      value === NO_ROLE ? undefined : deviceRoleMetaOf(value, t).icon,
  }
  const groupCaption: Readonly<Record<string, string>> = {
    [DEVICE_TABLE_TYPE_GROUP]: headers.type,
    [DEVICE_TABLE_ROLE_GROUP]: headers.role,
    [DEVICE_TABLE_INTEGRATION_GROUP]: headers.integration,
  }
  const barGroups: readonly DataTableFilterBarGroup[] = filterState.groups
    .filter((group) => !(hideFacetGroups ?? []).includes(group.id))
    .map((group) => ({
      id: group.id,
      label: groupCaption[group.id] ?? group.id,
      facets: group.facets,
      selected: group.selected,
      facetLabel: groupLabels[group.id] ?? ((value: string): string => value),
      ...(groupIcons[group.id] === undefined ? {} : { facetIcon: groupIcons[group.id] }),
      display: 'menu',
    }))

  const [chosenSize, setChosenSize] = usePersistedPageSize(
    pageSizeSelector ?? {
      storageKey: null,
      options: [pageSize ?? 0],
      defaultSize: pageSize ?? 0,
    },
  )
  const tablePageSize =
    pageSizeSelector === undefined ? pageSize : effectivePageSize(chosenSize, topRows.length)

  const filteredKeys = topRows.map(rowKeyOf)
  const selectedFiltered = selection
    ? filteredSelectionState(selection.selected, filteredKeys)
    : null
  const toggleSelected = (row: T): void => {
    if (selection === undefined) return
    const next = new Set(selection.selected)
    const key = rowKeyOf(row)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    selection.onChange(next)
  }

  const onRowClick =
    typeof rowClick === 'function'
      ? (row: T): void => rowClick(row)
      : rowClick === 'select' && selection !== undefined
        ? toggleSelected
        : undefined

  const selectionColumnProp =
    selection === undefined
      ? undefined
      : {
          selected: selection.selected,
          onChange: selection.onChange,
          rowLabel: (row: T): string =>
            selection.rowLabel?.(row) ??
            t('uiLibrary.deviceTable.selectRow', 'Select {{name}}', {
              name: row.name,
            }),
          pageLabel: t('uiLibrary.deviceTable.selectPage', 'Select the devices on this page'),
        }

  const empty =
    filterState.active && rows.length > 0
      ? (noMatchMessage ??
        t('uiLibrary.deviceListEmptyState.noMatch', 'No devices match the current filters'))
      : emptyMessage

  // Every drawn table (one, or one per tag group) reports its page; the union is
  // what the caller sees.
  const pagesByTable = useRef(new Map<string, readonly T[]>())
  // The table re-derives its rows every render, so the same page arrives as a
  // new array each time; a caller that keeps it in state would re-render this
  // table forever. Only a CHANGED set of rows is reported.
  const lastReported = useRef<readonly T[] | null>(null)
  const reportPage = (tableId: string, pageRows: readonly T[]): void => {
    if (pageRows.length === 0) pagesByTable.current.delete(tableId)
    else pagesByTable.current.set(tableId, pageRows)
    const next = [...pagesByTable.current.values()].flat()
    const last = lastReported.current
    if (last !== null && last.length === next.length && last.every((row, i) => row === next[i])) {
      return
    }
    lastReported.current = next
    onVisibleRowsChange?.(next)
  }

  const renderTable = (tableRows: readonly T[], tableId: string): JSX.Element => (
    <DataTable<T>
      onPageRowsChange={(r) => reportPage(tableId, r)}
      columns={resolvedColumns}
      rows={tableRows}
      rowKey={rowKeyOf}
      {...(onRowClick !== undefined ? { onRowClick } : {})}
      {...(selectionColumnProp !== undefined ? { selection: selectionColumnProp } : {})}
      {...(tablePageSize !== undefined && tablePageSize > 0 ? { pageSize: tablePageSize } : {})}
      {...(empty !== undefined ? { emptyMessage: empty } : {})}
      {...(maxBodyHeight !== undefined ? { maxBodyHeight } : {})}
      {...(bordered !== undefined ? { bordered } : {})}
      {...(defaultSort !== undefined ? { defaultSort } : {})}
      {...(rowClassName !== undefined ? { rowClassName } : {})}
      {...(rowState !== undefined ? { rowState } : {})}
      {...(tree !== undefined
        ? {
            renderExpanded: (row: T) => tree.renderChildren(row, treeApi.childrenOf(row)),
            isExpanded: (row: T) => treeApi.isOpen(row) && treeApi.childrenOf(row).length > 0,
          }
        : {})}
    />
  )

  const tagGroups = tagGrouping === null ? null : groupByTag(topRows, tagGrouping.getTags)

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      {filterable && (
        <DataTableFilterBar
          state={filterState.state}
          facets={filterState.facets}
          labels={{
            searchPlaceholder:
              searchPlaceholder ?? t('uiLibrary.deviceTable.search', 'Search devices'),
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
      {tagGroups !== null && topRows.length > 0 ? (
        <div className="space-y-4" data-testid="tag-groups-devices">
          {tagGroups.map((group) => (
            <section
              key={group.key}
              className="space-y-1.5"
              aria-label={group.tag ?? t('uiLibrary.tags.untagged', 'No tag')}
            >
              <h4 className="flex items-center gap-2 text-xs font-medium text-foreground-muted">
                {group.tag === null ? (
                  t('uiLibrary.tags.untagged', 'No tag')
                ) : (
                  <TagGroupChip name={group.tag} />
                )}
                <span className="tabular-nums text-foreground-subtle">{group.rows.length}</span>
              </h4>
              {renderTable(group.rows, group.key)}
            </section>
          ))}
        </div>
      ) : (
        renderTable(topRows, 'all')
      )}
      {pageSizeSelector !== undefined && (
        <div className="flex justify-end text-caption text-foreground-muted">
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

/** A tag's chip in a by-tag group header, styled from the registry. */
function TagGroupChip({ name }: { readonly name: string }): JSX.Element {
  const registry = useTagRegistry()
  return <TagChip name={name} entries={registry.entries} />
}
