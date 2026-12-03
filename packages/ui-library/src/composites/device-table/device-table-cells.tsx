/**
 * The shared cells of every device list: name (a real link to the device page)
 * + type icon, status, type, role, integration. `DeviceTable` composes them;
 * a caller that needs a different set passes its own `DataColumn`s beside them.
 */
import { devicePath } from '@dominevo/types'
import type { JSX, MouseEvent, ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { DataColumn } from '../data-table'
import { deviceIconGlyph, deviceRoleLabel, deviceTypeLabel } from '../device-meta'
import { StatusDot, type StatusDotStatus } from '../device-item/status-dot'

/** The slice of a device row the shared cells read. */
export interface DeviceTableRow {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly role?: string | null
  readonly online?: boolean
  readonly disabled?: boolean
  readonly addonId?: string
  readonly integrationId?: string | null
  /** The container this row hangs under (the tree option groups on it). */
  readonly parentDeviceId?: number | null
  /** Operator `display.hidden`: a tree leaves a hidden row out. */
  readonly display?: { readonly hidden?: boolean }
}

/** Which integration a row belongs to, as the Integration column and facet read it. */
export interface DeviceTableIntegration {
  readonly id: string
  readonly label: string
}

export type DeviceTableColumnId = 'name' | 'status' | 'type' | 'role' | 'integration'

export const DEFAULT_DEVICE_TABLE_COLUMNS: readonly DeviceTableColumnId[] = [
  'name',
  'status',
  'type',
  'role',
  'integration',
]

/** The status a row's dot shows: disabled beats offline beats online. */
export function deviceRowStatus(row: DeviceTableRow): StatusDotStatus {
  if (row.disabled === true) return 'disabled'
  if (row.online === false) return 'offline'
  return 'online'
}

const STATUS_RANK: Readonly<Record<StatusDotStatus, number>> = {
  online: 0,
  'recording-continuous': 0,
  'recording-events': 0,
  offline: 1,
  disabled: 2,
}

/** A plain primary click lets the host router navigate; a modified or middle click stays the browser's. */
export function isPlainPrimaryClick(e: MouseEvent<HTMLAnchorElement>): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
}

export interface DeviceNameCellProps {
  readonly row: DeviceTableRow
  readonly href: string
  readonly navigate: ((path: string) => void) | undefined
  readonly linked: boolean
  /** What the name reads as (a resolved label); default the row's own name. */
  readonly label?: ReactNode
  readonly children?: ReactNode
}

/**
 * Icon + name. The name is an `<a href>` built by `devicePath`, so middle-click
 * and "open in new tab" work. Its click stops there: the row's own handler must
 * not fire a second navigation.
 */
export function DeviceNameCell({
  row,
  href,
  navigate,
  linked,
  label,
  children,
}: DeviceNameCellProps): JSX.Element {
  const Icon = deviceIconGlyph(row.type, row.role)
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon className="size-4 shrink-0 text-foreground-muted" aria-hidden />
      {linked ? (
        <a
          href={href}
          title={row.name}
          className="min-w-0 truncate font-medium text-foreground hover:underline"
          onClick={(e) => {
            e.stopPropagation()
            if (navigate !== undefined && isPlainPrimaryClick(e)) {
              e.preventDefault()
              navigate(href)
            }
          }}
        >
          {label ?? row.name}
        </a>
      ) : (
        <span title={row.name} className="min-w-0 truncate font-medium text-foreground">
          {label ?? row.name}
        </span>
      )}
      {children}
    </span>
  )
}

export interface DeviceTableCellContext<T extends DeviceTableRow> {
  /** `undefined` when the table does not navigate by itself (the link still has its href). */
  readonly navigate: ((path: string) => void) | undefined
  readonly linkNames: boolean
  readonly integrationOf: ((row: T) => DeviceTableIntegration | null) | undefined
  readonly renderNameExtra: ((row: T) => ReactNode) | undefined
  readonly renderName: ((row: T) => ReactNode) | undefined
}

function TypeText({ type }: { readonly type: string }): JSX.Element {
  const t = useUiText()
  return <span className="truncate text-foreground-muted">{deviceTypeLabel(type, t)}</span>
}

function RoleText({ role }: { readonly role: string | null | undefined }): JSX.Element | null {
  const t = useUiText()
  if (role === null || role === undefined || role === '') return null
  return <span className="truncate text-foreground-muted">{deviceRoleLabel(role, t)}</span>
}

/** One preset column. Headers come from the caller (the library carries no strings of its own here). */
export function deviceTableColumn<T extends DeviceTableRow>(
  id: DeviceTableColumnId,
  headers: Readonly<Record<DeviceTableColumnId, string>>,
  ctx: DeviceTableCellContext<T>,
): DataColumn<T> {
  switch (id) {
    case 'name':
      return {
        key: 'name',
        mobile: 'primary',
        header: headers.name,
        sortValue: (row) => row.name.toLowerCase(),
        render: (row) => (
          <DeviceNameCell
            row={row}
            href={devicePath(row.id)}
            navigate={ctx.navigate}
            linked={ctx.linkNames}
            label={ctx.renderName?.(row)}
          >
            {ctx.renderNameExtra?.(row)}
          </DeviceNameCell>
        ),
      }
    case 'status':
      return {
        key: 'status',
        mobile: 'keep',
        header: headers.status,
        width: 'w-16',
        sortValue: (row) => STATUS_RANK[deviceRowStatus(row)],
        // The dot is a sized span meant for a flex row: bare in a table cell it
        // has no box and draws nothing.
        render: (row) => (
          <span className="inline-flex items-center">
            <StatusDot status={deviceRowStatus(row)} />
          </span>
        ),
      }
    case 'type':
      return {
        key: 'type',
        mobile: 'detail',
        header: headers.type,
        sortValue: (row) => deviceTypeLabel(row.type).toLowerCase(),
        render: (row) => <TypeText type={row.type} />,
      }
    case 'role':
      return {
        key: 'role',
        mobile: 'hidden',
        header: headers.role,
        sortValue: (row) => (row.role ? deviceRoleLabel(row.role).toLowerCase() : null),
        render: (row) => <RoleText role={row.role} />,
      }
    case 'integration':
      return {
        key: 'integration',
        mobile: 'hidden',
        header: headers.integration,
        sortValue: (row) => ctx.integrationOf?.(row)?.label.toLowerCase() ?? null,
        render: (row) => (
          <span className="truncate text-foreground-muted">
            {ctx.integrationOf?.(row)?.label ?? ''}
          </span>
        ),
      }
  }
}
