/**
 * <DeviceFleetTable> — the registry-device list of the admin (Devices, an
 * integration's devices, an integration's nested list): `DeviceTable` plus what
 * a fleet row carries — the live preview and quick actions, accessory rows under
 * a container, tags, the per-row delete and the Select batch mode.
 *
 * It owns no table logic of its own. Filters, search, sort, paging, the phone
 * bottom sheet and the confirmed delete are `DataTable` / `DeviceTable`; this
 * file only supplies the columns and the rows under a container.
 *
 * Reading order of a row:
 *   - the NAME is the link to the device page; a click on the row is never
 *     navigation (it opens the quick detail when the host mounts one, and
 *     selects while batch mode is on);
 *   - a phone shows the name, the row's main control and its status dot; every
 *     other action is in the row's bottom sheet.
 */
import { devicePath } from '@dominevo/types'
import { ChevronDown, ChevronRight, ListChecks, Trash2, X } from 'lucide-react'
import { useCallback, useMemo, useState, type JSX, type ReactNode } from 'react'
import { useDeviceQuickDetailOpen } from '../../contexts/device-quick-detail'
import { useUiText } from '../../contexts/ui-text'
import {
  DEVICE_LIST_PAGE_SIZE_DEFAULT,
  DEVICE_LIST_PAGE_SIZE_KEY,
  DEVICE_LIST_PAGE_SIZE_OPTIONS,
} from '../../hooks/use-device-list-page-size'
import type { UseDeviceProxyTrpc } from '../../hooks/use-device-proxy'
import { useIsPhone } from '../../hooks/use-is-mobile'
import type { RowOperationState } from '../../hooks/use-row-operations'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { IconAction } from '../icon-action'
import { DETACHED_ROW_API, type DataColumn, type DataTableRowApi } from '../data-table'
import { useDeviceLabel } from '../device-name'
import { DeviceOwnerTag } from '../device-owner'
import { DeviceUseSummary } from '../device-use-summary'
import { DeviceItemActions } from '../device-item/actions'
import { groupChildrenByLayout } from '../device-item/child-layout'
import { ContainerChildrenProvider } from '../device-item/container-children-context'
import { DeviceItemHeader, DeviceLeadIcon } from '../device-item/header'
import {
  deviceItemParentOf,
  effectiveOnline,
  effectiveType,
  resolveFlags,
  type DeviceItemDevice,
  type DeviceItemParent,
} from '../device-item/helpers'
import { OpenPageQuickAction } from '../device-item/open-page-quick-action'
import { DeviceItemPreview } from '../device-item/preview'
import { RowModelsProvider } from '../device-item/row-models-context'
import { StatusDot } from '../device-item/status-dot'
import { TagChipList } from '../tags/tag-chip'
import { TagEntriesProvider, useTagEntries } from '../tags/tag-entries-context'
import { useTagRegistry } from '../tags/use-tag-registry'
import { DeviceBatchActionsBar } from './batch-actions-bar'
import {
  DeviceTable,
  DEVICE_TABLE_INTEGRATION_GROUP,
  type DeviceTableTreeApi,
} from './device-table'
import type { DeviceTableIntegration } from './device-table-cells'
import type { DeviceIntegrationResolution, DeviceIntegrationResolver } from './device-integration'
import {
  COLUMN_BREAKPOINT_CLASS,
  NAME_COLUMN_WIDTH_CLASS,
  SHEET_WHOLE_CONTROL_CLASS,
  type TableContext,
} from './fleet-columns'
import { FleetControlsBound } from './fleet-controls-bound'
import { groupTopLevelAndAccessories } from './group'
import { hardwareLabel } from './hardware'
import { deviceTypeLabel } from '../device-meta'
import {
  rowHardwareState,
  useDeviceHardware,
  type RowHardwareState,
  withHardware,
} from './use-device-hardware'
import { LastSeen } from '../device-item/last-seen'
import { LAST_SEEN_COLUMN_CLASS, lastSeenSortValue } from './last-seen-column'
import { HardwareCell } from './hardware-cell'
import { Skeleton } from '../../primitives/skeleton'
import { rowModelDeviceIds } from './row-model-ids'
import { useDeviceFilterUrlState } from './url-state'

/** One entry of the integration filter: `id` is the integration ADDON id (`Integration.addonId`) and `name` its generic name ("Reolink"). A device is matched through its RESOLVED integration (D659), never its serving `addonId`. */
export interface DeviceListIntegrationOption {
  readonly id: string
  readonly name: string
  readonly icon?: ReactNode
}

export type DeviceListIntegrationIconResolver = (
  device: DeviceItemDevice,
  integration: DeviceIntegrationResolution,
) => ReactNode | null

/** Self-managed batch-mode bulk-action callbacks (see `batchActions`). */
export interface DeviceListBatchActions {
  readonly remove: (input: { deviceId: number }) => void
  readonly disable: (input: { deviceId: number }) => void
  readonly enable: (input: { deviceId: number }) => void
}

export interface DeviceFleetTableProps {
  /** Where the table is rendered: `devices` (all columns) or `integration-detail` (no Type column). */
  readonly context?: TableContext
  readonly devices: readonly DeviceItemDevice[]
  readonly trpc: UseDeviceProxyTrpc
  /** Names the integrations the filter offers a menu for; the row's own integration comes from `integrationOf`. */
  readonly filters?: {
    readonly integrations?: readonly DeviceListIntegrationOption[]
  }
  /** Which integration a row belongs to — `deviceIntegrationResolver(integrations)`. */
  readonly integrationOf?: DeviceIntegrationResolver
  /** A parent context locking one integration: the rows are narrowed to it and its filter menu is hidden. */
  readonly forceIntegrationId?: string
  /** The badge beside a row's name, given the row and its resolved integration. */
  readonly resolveIntegrationIcon?: DeviceListIntegrationIconResolver
  readonly resolveParent?: (parentId: number) => DeviceItemParent | null
  /** The host router's navigate, given a device id. Without it the name link follows its href. */
  readonly onNavigate?: (deviceId: number) => void
  /** Rows per page when the viewer has not chosen one. Default 50. */
  readonly pageSize?: number
  readonly urlScope?: 'root' | 'nested'
  /** LocalStorage key prefix. Default `devices` (root) or `integrations:nested`. */
  readonly lsKey?: string
  /** A trailing per-row control (top-level rows only). */
  readonly renderRowAction?: (device: DeviceItemDevice) => ReactNode
  /** Per-row confirmed DELETE: a trash button (a phone: the row sheet). Omit and no delete renders. */
  readonly onDeleteDevice?: (device: DeviceItemDevice) => void | Promise<unknown>
  /** A removal in flight, per row (`useDeviceRemoval().rowOperation`). */
  readonly rowOperation?: (device: DeviceItemDevice) => RowOperationState | undefined
  /** Opt into the Select batch mode (checkboxes + a bulk bar). */
  readonly batchActions?: DeviceListBatchActions
}

interface FleetCellContext {
  readonly trpc: UseDeviceProxyTrpc
  readonly context: TableContext
  readonly resolveIntegrationIcon: ((device: DeviceItemDevice) => ReactNode | null) | undefined
  /** The label of a type: its translated name. */
  readonly typeLabel: (type: string) => string
  /** The integration INSTANCE a row belongs to, as the Instance column writes it. */
  readonly instanceLabel: (device: DeviceItemDevice) => string | null
  readonly resolveParent: ((parentId: number) => DeviceItemParent | null) | undefined
  readonly onNavigatePath: ((path: string) => void) | undefined
  readonly onOpenDevice: ((deviceId: number) => void) | undefined
  readonly renderRowAction: ((device: DeviceItemDevice) => ReactNode) | undefined
}

// Indent of the first cell: a device adopted under an NVR reads as its child.
const INDENTING_PARENT_TYPES: ReadonlySet<string> = new Set(['nvr'])
const INDENT_CLASS: Readonly<Record<0 | 1 | 2, string>> = {
  0: '',
  1: 'pl-4',
  2: 'pl-8',
}

function topLevelIndentLevel(device: DeviceItemDevice, parentType: string | null): 0 | 1 {
  if (device.parentDeviceId === null || device.parentDeviceId === undefined) return 0
  if (parentType === null) return 0
  return INDENTING_PARENT_TYPES.has(parentType.toLowerCase()) ? 1 : 0
}

function displayStatusOf(
  device: DeviceItemDevice,
  children: readonly DeviceItemDevice[],
): 'online' | 'offline' | 'disabled' {
  if (device.disabled) return 'disabled'
  return effectiveOnline(device, children) ? 'online' : 'offline'
}

interface FleetNameCellProps {
  readonly device: DeviceItemDevice
  readonly cell: FleetCellContext
  readonly tree: DeviceTableTreeApi<DeviceItemDevice>
  readonly accessory?: { readonly parent: DeviceItemParent }
}

/** Chevron, glyph, the NAME as a link, id/stableId, the parent badge and the tags. */
function FleetNameCell({ device, cell, tree, accessory }: FleetNameCellProps): JSX.Element {
  const tagEntries = useTagEntries()
  const isAccessory = accessory !== undefined
  const children = isAccessory ? [] : tree.childrenOf(device)
  const flags = resolveFlags({
    trpc: cell.trpc,
    device,
    showChildrenAccordion: !isAccessory,
  })
  const parentRow = isAccessory ? undefined : tree.parentOf(device)
  const parent: DeviceItemParent | null = isAccessory
    ? accessory.parent
    : device.parentDeviceId === null || device.parentDeviceId === undefined
      ? null
      : (cell.resolveParent?.(device.parentDeviceId) ?? null)
  const indent: 0 | 1 | 2 = isAccessory ? 2 : topLevelIndentLevel(device, parentRow?.type ?? null)
  return (
    <div className={cn('min-w-0', NAME_COLUMN_WIDTH_CLASS, INDENT_CLASS[indent])}>
      <DeviceItemHeader
        trpc={cell.trpc}
        device={device}
        variant="compact"
        flags={flags}
        parent={parent}
        nameForm={isAccessory ? 'nested' : 'compact'}
        // The Type column carries the glyph from `lg` up; below it (and for a nested
        // accessory, which has no Type column) it stays beside the name.
        {...(cell.context === 'devices' && !isAccessory ? { leadIconFrom: 'lg' as const } : {})}
        integrationIcon={
          cell.context === 'devices' && !isAccessory
            ? (cell.resolveIntegrationIcon?.(device) ?? null)
            : null
        }
        hasChildren={children.length > 0}
        expanded={tree.isOpen(device)}
        onToggleExpand={() => tree.toggle(device)}
        onNavigateToParent={(id) => cell.onOpenDevice?.(id)}
        fullNameBelowMd
        nameLink={{
          href: devicePath(device.id),
          onNavigate: cell.onNavigatePath,
        }}
        nameTrailing={<DeviceOwnerTag ownerUserId={device.ownerUserId} />}
        below={<TagChipList tags={device.tags} entries={tagEntries} className="mt-1" />}
      />
    </div>
  )
}

interface FleetControlsCellProps {
  readonly device: DeviceItemDevice
  readonly cell: FleetCellContext
  readonly children: readonly DeviceItemDevice[]
  readonly withRowAction: boolean
  readonly table: DataTableRowApi<DeviceItemDevice>
  readonly onDelete: ((device: DeviceItemDevice) => void | Promise<unknown>) | undefined
}

/**
 * The trailing cell, under one width bound for every type. From `sm` up: the live
 * control, quick actions, the preview (battery, snapshot), the caller's row action,
 * delete and the status dot; a control past the bound folds behind "more controls".
 * On a phone: the main control, folded, and the dot (the rest is in the row's sheet).
 */
function FleetControlsCell({
  device,
  cell,
  children,
  withRowAction,
  table,
  onDelete,
}: FleetControlsCellProps): JSX.Element {
  const phone = useIsPhone()
  const flags = resolveFlags({ trpc: cell.trpc, device })
  const status = displayStatusOf(device, children)
  const isCamera = device.isCamera ?? device.type.toLowerCase() === 'camera'
  const controls = (
    <DeviceItemActions
      trpc={cell.trpc}
      device={device}
      flags={flags}
      controlPlacement="table"
      part={phone ? 'main' : 'all'}
    />
  )
  return (
    <FleetControlsBound phone={phone} controls={controls} allControls={controls}>
      {!phone && cell.onOpenDevice !== undefined && (
        <OpenPageQuickAction deviceId={device.id} onOpenPage={cell.onOpenDevice} />
      )}
      <DeviceItemPreview
        trpc={cell.trpc}
        device={device}
        status={status}
        enabled={flags.showSnapshot && isCamera}
        showStatusPills
      />
      {!phone && withRowAction && cell.renderRowAction !== undefined && (
        <span onClick={(e) => e.stopPropagation()}>{cell.renderRowAction(device)}</span>
      )}
      {!phone && onDelete !== undefined && (
        <FleetDeleteButton device={device} table={table} onDelete={onDelete} />
      )}
      <StatusDot status={status} />
    </FleetControlsBound>
  )
}

interface FleetDeleteProps {
  readonly device: DeviceItemDevice
  readonly table: DataTableRowApi<DeviceItemDevice>
  readonly onDelete: (device: DeviceItemDevice) => void | Promise<unknown>
}

/** The confirmed delete: the table asks, dims the row until it settles, and shows a failure on it. */
function useFleetDelete({ device, table, onDelete }: FleetDeleteProps): () => void {
  const t = useUiText()
  const label = useDeviceLabel(device, 'full')
  return () => {
    const name = label.trim() !== '' ? label : `#${String(device.id)}`
    void table.destructive(device, {
      title: t('uiLibrary.deviceDeleteAction.title', 'Delete device?'),
      message: t(
        'uiLibrary.deviceDeleteAction.message',
        'This will remove "{{label}}" and all its settings. This action cannot be undone.',
        { label: name },
      ),
      confirmLabel: t('uiLibrary.deviceDeleteAction.confirm', 'Delete'),
      renderBody: (gate) => <DeviceUseSummary deviceId={device.id} gate={gate} />,
      run: async () => {
        await onDelete(device)
      },
    })
  }
}

/** The trash in the row's trailing cell (from `sm` up). */
function FleetDeleteButton(props: FleetDeleteProps): JSX.Element {
  const t = useUiText()
  const requestDelete = useFleetDelete(props)
  return (
    <span
      onClick={(e) => e.stopPropagation()}
      data-testid={`device-row-delete-${String(props.device.id)}`}
    >
      <IconAction
        icon={Trash2}
        label={t('uiLibrary.deviceDeleteAction.deleteDevice', 'Delete device')}
        danger
        onClick={requestDelete}
      />
    </span>
  )
}

/** The same delete as a row of the phone sheet. */
function FleetDeleteSheetButton(props: FleetDeleteProps): JSX.Element {
  const t = useUiText()
  const requestDelete = useFleetDelete(props)
  return (
    <Button variant="danger" size="sm" onClick={requestDelete}>
      {t('uiLibrary.deviceDeleteAction.deleteDevice', 'Delete device')}
    </Button>
  )
}

const FLAT_TREE: DeviceTableTreeApi<DeviceItemDevice> = {
  childrenOf: () => [],
  parentOf: () => undefined,
  isOpen: () => false,
  toggle: () => undefined,
}

interface FleetChildRowProps {
  readonly accessory: DeviceItemDevice
  readonly parentName: string
  readonly rowParent: DeviceItemParent
  readonly cell: FleetCellContext
  /** The synthetic Disabled section reads de-emphasised. */
  readonly muted?: boolean
}

/** One accessory under its container: the name link, the type, the live control and the dot. */
function FleetChildRow({
  accessory,
  parentName,
  rowParent,
  cell,
  muted,
}: FleetChildRowProps): JSX.Element {
  return (
    <div
      className={cn(
        'flex items-center gap-2 border-b border-border-subtle/40 bg-foreground-subtle/[0.03] px-2 py-1.5',
        muted === true && 'opacity-60',
      )}
      data-testid="device-accessory-row"
    >
      <div className="min-w-0 flex-1">
        <FleetNameCell
          device={accessory}
          cell={cell}
          tree={FLAT_TREE}
          accessory={{ parent: { ...rowParent, name: parentName } }}
        />
      </div>
      {cell.context === 'devices' && (
        <span className="hidden w-24 shrink-0 whitespace-nowrap text-caption text-foreground-subtle lg:inline">
          {cell.typeLabel(effectiveType(accessory, undefined))}
        </span>
      )}
      <FleetControlsCell
        device={accessory}
        cell={cell}
        children={[]}
        withRowAction={false}
        table={DETACHED_ROW_API}
        onDelete={undefined}
      />
    </div>
  )
}

interface FleetChildrenProps {
  readonly parent: DeviceItemDevice
  readonly children: readonly DeviceItemDevice[]
  readonly cell: FleetCellContext
}

/**
 * The accessories of an open container: ungrouped ones plainly, then the
 * provider's `childLayout` sections (collapsible, open unless declared
 * collapsed), then the synthetic Disabled section last, muted and collapsed.
 */
function FleetChildren({ parent, children, cell }: FleetChildrenProps): JSX.Element {
  const grouped = useMemo(
    () => groupChildrenByLayout(parent.stableId, children, parent.childLayout),
    [parent.stableId, parent.childLayout, children],
  )
  const rowParent = deviceItemParentOf(parent, children)
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => {
    const titles = grouped.sections.filter((s) => !s.defaultOpen).map((s) => s.title)
    if (grouped.disabledSection !== undefined && !grouped.disabledSection.defaultOpen) {
      titles.push(grouped.disabledSection.title)
    }
    return new Set(titles)
  })
  const toggle = (title: string): void =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  const rows = (list: readonly DeviceItemDevice[], muted?: boolean): ReactNode =>
    list.map((a) => (
      <FleetChildRow
        key={a.id}
        accessory={a}
        parentName={parent.name}
        rowParent={rowParent}
        cell={cell}
        muted={muted}
      />
    ))
  const section = (
    s: {
      readonly title: string
      readonly children: readonly DeviceItemDevice[]
    },
    muted: boolean,
  ): ReactNode => {
    const open = !closed.has(s.title)
    return (
      <div key={s.title} className={cn(muted && 'opacity-60')}>
        <button // ui-check-ok: a full-width collapsible section header, not a push button
          type="button"
          onClick={() => toggle(s.title)}
          className="flex w-full items-center gap-1.5 border-b border-border-subtle/40 bg-surface py-1 pl-8 pr-2 text-left transition-colors hover:bg-surface-hover"
          aria-expanded={open}
        >
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-foreground-subtle" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-foreground-subtle" />
          )}
          <span className="flex-1 truncate text-caption font-semibold uppercase tracking-wide text-foreground-subtle">
            {s.title}
          </span>
          <span className="text-caption font-medium tabular-nums text-foreground-subtle">
            {s.children.length}
          </span>
        </button>
        {open && rows(s.children, muted)}
      </div>
    )
  }
  return (
    <div>
      {rows(grouped.ungrouped)}
      {grouped.sections.map((s) => section(s, false))}
      {grouped.disabledSection !== undefined && section(grouped.disabledSection, true)}
    </div>
  )
}

interface FleetColumnArgs {
  readonly cell: FleetCellContext
  readonly onDelete: ((device: DeviceItemDevice) => void | Promise<unknown>) | undefined
  /** While a batch is active a phone tap selects: the sheet is not offered. */
  readonly batchActive: boolean
  /** A row with the hardware identity the page's full listing answered for it. */
  readonly withHardware: (device: DeviceItemDevice) => DeviceItemDevice
  readonly hardwareState: (device: DeviceItemDevice) => RowHardwareState
  readonly headers: {
    readonly name: string
    readonly type: string
    readonly instance: string
    readonly hardware: string
    readonly lastSeen: string
    readonly preview: string
    readonly actions: string
    readonly delete: string
  }
}

type FleetColumn = (tree: DeviceTableTreeApi<DeviceItemDevice>) => DataColumn<DeviceItemDevice>

/** Phone sheet: everything the phone row does not carry, led by the row's own controls. */
function SheetActions({
  device,
  cell,
}: {
  readonly device: DeviceItemDevice
  readonly cell: FleetCellContext
}): JSX.Element {
  const flags = resolveFlags({ trpc: cell.trpc, device })
  return (
    <span className={cn('flex flex-wrap items-center gap-2', SHEET_WHOLE_CONTROL_CLASS)}>
      <DeviceItemActions
        trpc={cell.trpc}
        device={device}
        flags={flags}
        controlPlacement="table"
        part="main"
      />
      <DeviceItemActions trpc={cell.trpc} device={device} flags={flags} part="lead" />
      {cell.renderRowAction?.(device)}
      <DeviceItemActions trpc={cell.trpc} device={device} flags={flags} part="rest" />
    </span>
  )
}

function fleetColumns(args: FleetColumnArgs): readonly FleetColumn[] {
  const { cell, onDelete, batchActive, headers, withHardware: hardwareOf, hardwareState } = args
  const columns: FleetColumn[] = [
    (tree) => ({
      key: 'name',
      mobile: 'primary',
      header: headers.name,
      sortValue: (d) => d.name.toLowerCase(),
      render: (d) => <FleetNameCell device={d} cell={cell} tree={tree} />,
    }),
  ]
  if (cell.context === 'devices') {
    columns.push(
      (tree) => ({
        key: 'type',
        mobile: 'hidden',
        header: headers.type,
        width: COLUMN_BREAKPOINT_CLASS.type,
        sortValue: (d) => cell.typeLabel(effectiveType(d, tree.childrenOf(d))).toLowerCase(),
        render: (d) => (
          <span className="flex items-center gap-1.5 text-caption text-foreground-subtle">
            <DeviceLeadIcon
              trpc={cell.trpc}
              device={d}
              iconClass="h-3.5 w-3.5 flex-shrink-0 text-foreground-subtle"
            />
            <span className="truncate">{cell.typeLabel(effectiveType(d, tree.childrenOf(d)))}</span>
          </span>
        ),
      }),
      () => ({
        key: 'integration',
        mobile: 'hidden',
        header: headers.instance,
        width: cn(COLUMN_BREAKPOINT_CLASS.integration, 'w-36 max-w-[9rem]'),
        sortValue: (d) => (cell.instanceLabel(d) ?? '').toLowerCase(),
        render: (d) => (
          <span className="block truncate text-caption text-foreground-subtle">
            {cell.instanceLabel(d) ?? (
              <Skeleton className="h-3 w-16" data-testid="instance-pending" />
            )}
          </span>
        ),
      }),
    )
  }
  columns.push(
    () => ({
      key: 'manufacturer',
      mobile: 'hidden',
      header: headers.hardware,
      width: cn(COLUMN_BREAKPOINT_CLASS.manufacturer, 'w-40 max-w-[10rem]'),
      sortValue: (d) => hardwareLabel(hardwareOf(d))?.toLowerCase() ?? null,
      render: (d) => <HardwareCell device={hardwareOf(d)} state={hardwareState(d)} />,
    }),
    () => ({
      key: 'lastSeen',
      mobile: 'hidden',
      header: headers.lastSeen,
      width: cn(LAST_SEEN_COLUMN_CLASS, 'w-32'),
      sortValue: (d) => lastSeenSortValue(d.lastSeenAt),
      render: (d) => <LastSeen lastSeenAt={d.lastSeenAt} bare />,
    }),
    (tree) => ({
      key: 'preview',
      mobile: 'keep',
      header: headers.preview,
      align: 'right',
      width: 'w-32',
      notSortableReason: headers.preview,
      render: (d, _i, table) => (
        <FleetControlsCell
          device={d}
          cell={cell}
          children={tree.childrenOf(d)}
          withRowAction
          table={table}
          onDelete={onDelete}
        />
      ),
    }),
  )
  if (!batchActive) {
    columns.push(() => ({
      key: 'sheet-actions',
      mobile: 'sheet',
      header: headers.actions,
      width: 'sm:hidden',
      notSortableReason: headers.actions,
      render: (d) => <SheetActions device={d} cell={cell} />,
    }))
    if (onDelete !== undefined) {
      columns.push(() => ({
        key: 'sheet-delete',
        mobile: 'sheet',
        header: headers.delete,
        width: 'sm:hidden',
        notSortableReason: headers.delete,
        render: (d, _i, table) => (
          <FleetDeleteSheetButton device={d} table={table} onDelete={onDelete} />
        ),
      }))
    }
  }
  return columns
}

export function DeviceFleetTable(props: DeviceFleetTableProps): JSX.Element {
  const t = useUiText()
  const {
    devices,
    trpc,
    context = 'devices',
    integrationOf,
    forceIntegrationId,
    resolveIntegrationIcon,
    resolveParent,
    onNavigate,
    pageSize = DEVICE_LIST_PAGE_SIZE_DEFAULT,
    urlScope = 'root',
    lsKey = urlScope === 'root' ? 'devices' : 'integrations:nested',
    renderRowAction,
    onDeleteDevice,
    rowOperation,
    batchActions,
  } = props

  const tagRegistry = useTagRegistry()
  const openQuickDetail = useDeviceQuickDetailOpen()
  const filterControl = useDeviceFilterUrlState({ scope: urlScope, lsKey })

  // Batch mode: OFF by default; the list owns activation and the selection.
  const [batchActive, setBatchActive] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set())
  const exitBatch = (): void => {
    setSelected(new Set())
    setBatchActive(false)
  }

  const resolve = useCallback<DeviceIntegrationResolver>(
    (device) => (integrationOf !== undefined ? integrationOf(device) : { kind: 'unknown' }),
    [integrationOf],
  )
  const integrationOptions = props.filters?.integrations
  const rowIntegration = useCallback(
    (device: DeviceItemDevice): DeviceTableIntegration | null => {
      const found = resolve(device)
      if (found.kind !== 'resolved') return null
      // The filter lists one entry per integration ADDON ("Reolink"), whatever
      // the instance ("Casa", "Homehub"); the Instance column names the instance.
      const named = integrationOptions?.find((o) => o.id === found.integration.addonId)
      return {
        id: found.integration.addonId,
        label: named?.name ?? found.integration.addonId,
      }
    },
    [resolve, integrationOptions],
  )
  const instanceLabel = useCallback(
    (device: DeviceItemDevice): string | null => {
      const found = resolve(device)
      switch (found.kind) {
        case 'resolved':
          return found.integration.name ?? found.integration.id
        case 'unknown':
          return null
        case 'orphan':
        case 'unlinked':
          return t('uiLibrary.deviceTable.noIntegration', 'No integration')
      }
    },
    [resolve, t],
  )
  const typeLabel = useCallback((type: string): string => deviceTypeLabel(type, t), [t])

  // A parent context locking one integration narrows the rows themselves.
  const rows = useMemo(
    () =>
      forceIntegrationId === undefined
        ? devices
        : devices.filter((d) => {
            const found = resolve(d)
            return found.kind === 'resolved' && found.integration.id === forceIntegrationId
          }),
    [devices, forceIntegrationId, resolve],
  )

  // An integration filter over rows whose integration is not KNOWN yet matched
  // nothing because it could not judge, not because nothing is there (D315).
  const integrationPending =
    (forceIntegrationId !== undefined ||
      (filterControl.state.groups?.[DEVICE_TABLE_INTEGRATION_GROUP]?.length ?? 0) > 0) &&
    devices.some((d) => resolve(d).kind === 'unknown')

  const onNavigatePath = useMemo(
    () =>
      onNavigate === undefined
        ? undefined
        : (path: string): void => onNavigate(deviceIdOfPath(path)),
    [onNavigate],
  )
  const cell = useMemo<FleetCellContext>(
    () => ({
      trpc,
      context,
      resolveIntegrationIcon:
        resolveIntegrationIcon === undefined
          ? undefined
          : (d) => resolveIntegrationIcon(d, resolve(d)),
      typeLabel,
      instanceLabel,
      resolveParent,
      onNavigatePath,
      onOpenDevice: onNavigate,
      renderRowAction,
    }),
    [
      trpc,
      context,
      typeLabel,
      instanceLabel,
      resolveIntegrationIcon,
      resolve,
      resolveParent,
      onNavigatePath,
      onNavigate,
      renderRowAction,
    ],
  )

  // Containers, their accessories and the model ids a page of rows needs are
  // resolved from the whole fleet, so a filtered-out accessory still informs
  // its container's glyph and control.
  const all = useMemo(() => groupTopLevelAndAccessories(devices), [devices])
  // The row models the drawn rows read are asked for in ONE batched query keyed
  // on the rows ON SCREEN (the table reports its current page after filter and
  // sort). Until the first report, the head of the list stands in for the page.
  const [visible, setVisible] = useState<readonly DeviceItemDevice[] | null>(null)
  // A report naming the same rows as the last one changes nothing (and must not
  // re-render, or the table's own report would loop).
  const reportVisible = useCallback((rows: readonly DeviceItemDevice[]): void => {
    setVisible((prev) =>
      prev !== null && prev.length === rows.length && prev.every((r, i) => r === rows[i])
        ? prev
        : rows,
    )
  }, [])
  // The Hardware column reads `metadata`, which a slim listing never carries: the rows
  // on screen are asked for it (see `use-device-hardware.ts`).
  const hardware = useDeviceHardware(visible ?? all.topLevel.slice(0, pageSize))
  const hardwareOf = useCallback(
    (device: DeviceItemDevice): DeviceItemDevice => withHardware(device, hardware.byId),
    [hardware],
  )
  const hardwareState = useCallback(
    (device: DeviceItemDevice): RowHardwareState => rowHardwareState(device, hardware),
    [hardware],
  )

  const columns = useMemo(
    () =>
      fleetColumns({
        cell,
        onDelete: onDeleteDevice,
        batchActive,
        withHardware: hardwareOf,
        hardwareState,
        headers: {
          name: t('uiLibrary.deviceTable.name', 'Name'),
          type: t('uiLibrary.deviceTable.type', 'Type'),
          instance: t('uiLibrary.deviceTable.instance', 'Instance'),
          hardware: t('uiLibrary.deviceTable.hardware', 'Hardware'),
          lastSeen: t('uiLibrary.deviceTable.lastSeen', 'Last seen'),
          preview: t('uiLibrary.deviceTable.preview', 'Preview'),
          actions: t('uiLibrary.deviceFleet.actions', 'Actions'),
          delete: t('uiLibrary.deviceFleet.delete', 'Delete'),
        },
      }),
    [cell, onDeleteDevice, batchActive, hardwareOf, hardwareState, t],
  )

  const modelIds = useMemo(
    () => rowModelDeviceIds(visible ?? all.topLevel.slice(0, pageSize), all.accessoriesByParent),
    [visible, all, pageSize],
  )

  const rowClick = batchActive
    ? 'select'
    : openQuickDetail !== null
      ? (d: DeviceItemDevice): void => openQuickDetail(d.id)
      : 'none'

  const batchToggle =
    batchActions === undefined ? undefined : batchActive ? (
      <Button variant="outline" size="sm" onClick={exitBatch}>
        <X className="h-3 w-3" />
        {t('uiLibrary.deviceModeList.done', 'Done')}
      </Button>
    ) : (
      <Button variant="outline" size="sm" onClick={() => setBatchActive(true)}>
        <ListChecks className="h-3 w-3" />
        {t('uiLibrary.deviceModeList.select', 'Select')}
      </Button>
    )

  const pendingText = t(
    'uiLibrary.deviceListEmptyState.loadingIntegrations',
    'Loading integrations…',
  )
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {batchActions !== undefined && batchActive && (
        <DeviceBatchActionsBar
          selectedIds={selected}
          onClear={() => setSelected(new Set())}
          remove={batchActions.remove}
          disable={batchActions.disable}
          enable={batchActions.enable}
        />
      )}
      <TagEntriesProvider value={tagRegistry.entries}>
        <ContainerChildrenProvider value={all.accessoriesByParent}>
          <RowModelsProvider deviceIds={modelIds}>
            <DeviceTable<DeviceItemDevice>
              rows={integrationPending ? NO_ROWS : rows}
              columns={columns}
              navigation="device"
              onNavigate={onNavigatePath}
              rowClick={rowClick}
              {...(batchActive
                ? {
                    selection: {
                      selected: new Set([...selected].map(String)),
                      onChange: (next: ReadonlySet<string>) =>
                        setSelected(new Set([...next].map(Number))),
                    },
                  }
                : {})}
              integrationOf={rowIntegration}
              onVisibleRowsChange={reportVisible}
              extraSearchText={(d) => [d.stableId, instanceLabel(d) ?? '']}
              filter={{ control: filterControl, trailing: batchToggle }}
              hideFacetGroups={
                forceIntegrationId === undefined ? [] : [DEVICE_TABLE_INTEGRATION_GROUP]
              }
              tree={{
                typeOf: (row, children) => effectiveType(row, children),
                renderChildren: (parent, children) => (
                  <FleetChildren parent={parent} children={children} cell={cell} />
                ),
              }}
              tags={{ section: lsKey, getTags: deviceTags }}
              pageSizeSelector={{
                storageKey: DEVICE_LIST_PAGE_SIZE_KEY,
                options: DEVICE_LIST_PAGE_SIZE_OPTIONS,
                defaultSize: pageSize,
              }}
              rowState={rowOperation}
              emptyMessage={
                integrationPending
                  ? pendingText
                  : t('uiLibrary.deviceListEmptyState.noDevices', 'No devices yet')
              }
              {...(integrationPending ? { noMatchMessage: pendingText } : {})}
              searchLabel={t(
                'uiLibrary.deviceModeList.searchAria',
                'Search devices by name, stableId or tag',
              )}
              searchPlaceholder={t(
                'uiLibrary.deviceModeList.searchPlaceholder',
                'Search by name, stableId or tag',
              )}
            />
          </RowModelsProvider>
        </ContainerChildrenProvider>
      </TagEntriesProvider>
    </div>
  )
}

/** While the integrations are unanswered a selected integration judges nothing: show none, never the whole fleet (D315). */
const NO_ROWS: readonly DeviceItemDevice[] = []

/** A device's operator tags (D1054); stable, so it keys the filter memos. */
function deviceTags(device: DeviceItemDevice): readonly string[] | undefined {
  return device.tags
}

/** The id out of a `devicePath(id)`. */
function deviceIdOfPath(path: string): number {
  return Number(path.slice(path.lastIndexOf('/') + 1))
}
