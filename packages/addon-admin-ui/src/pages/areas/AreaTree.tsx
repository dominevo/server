/**
 * The area tree, as ONE `DataTable`: a row per area in tree order, the name
 * indented by depth, a chevron to collapse an area that has children. Selecting
 * a row selects the area; the actions (add inside, edit, delete) are the row's
 * menu. A delete names what moves and where (`areaDeleteMessage`) before it runs.
 */
import { type Area, LOCATION_ICON_FALLBACK, resolveIconKey } from '@dominevo/types'
import {
  Badge,
  DataTable,
  IconButton,
  KebabMenu,
  TABLE_SCROLL_MAX_H,
  resolveDisplayIcon,
  useIconGlyphsVersion,
  type DataColumn,
} from '@dominevo/ui-library'
import { ChevronDown, ChevronRight, MapPin, Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  areaDeleteImpact,
  areaDeleteMessage,
  areaRows,
  type AreaRow,
  type DeviceAreaRef,
} from './area-model'

/** Indent per depth; a fixed set of utilities (a computed class would be purged). */
const INDENT = ['ps-0', 'ps-4', 'ps-8', 'ps-12', 'ps-16', 'ps-20', 'ps-24'] as const

export interface AreaTreeProps {
  readonly areas: readonly Area[]
  /** Top-level devices: the Devices column counts what the panel lists. */
  readonly devices: readonly DeviceAreaRef[]
  /** Every device, accessories included: a delete moves them with their parent. */
  readonly allDevices: readonly DeviceAreaRef[]
  readonly selectedId: string | null
  readonly collapsed: ReadonlySet<string>
  readonly onToggleCollapsed: (id: string) => void
  readonly onSelect: (id: string) => void
  readonly onAddChild: (parent: Area) => void
  readonly onEdit: (area: Area) => void
  readonly onDelete: (area: Area) => Promise<unknown>
}

export function AreaTree({
  areas,
  devices,
  allDevices,
  selectedId,
  collapsed,
  onToggleCollapsed,
  onSelect,
  onAddChild,
  onEdit,
  onDelete,
}: AreaTreeProps) {
  const { t } = useTranslation()
  useIconGlyphsVersion()
  const rows = useMemo(() => areaRows(areas, devices, collapsed), [areas, devices, collapsed])

  const columns: readonly DataColumn<AreaRow>[] = [
    {
      key: 'name',
      mobile: 'primary',
      header: t('areas.tree.name', 'Area'),
      notSortableReason: t('areas.tree.orderNotSortable', 'Areas are listed in tree order.'),
      render: (row) => {
        const Icon =
          resolveDisplayIcon(resolveIconKey(row.area.icon, LOCATION_ICON_FALLBACK)) ?? MapPin
        return (
          <span
            className={`flex items-center gap-1 ${INDENT[Math.min(row.depth, INDENT.length - 1)]}`}
          >
            {row.hasChildren ? (
              <IconButton
                variant="ghost"
                size="sm"
                icon={collapsed.has(row.area.id) ? ChevronRight : ChevronDown}
                aria-label={
                  collapsed.has(row.area.id)
                    ? t('areas.tree.expand', {
                        name: row.area.name,
                        defaultValue: 'Expand {{name}}',
                      })
                    : t('areas.tree.collapse', {
                        name: row.area.name,
                        defaultValue: 'Collapse {{name}}',
                      })
                }
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleCollapsed(row.area.id)
                }}
              />
            ) : (
              <span className="inline-block w-7 shrink-0" aria-hidden />
            )}
            <Icon className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" aria-hidden />
            <span className="truncate font-medium text-foreground">{row.area.name}</span>
          </span>
        )
      },
    },
    {
      key: 'devices',
      mobile: 'keep',
      header: t('areas.tree.devices', 'Devices'),
      align: 'right',
      width: 'w-20',
      render: (row) =>
        row.deviceCount > 0 ? (
          <Badge>{row.deviceCount}</Badge>
        ) : (
          <span className="text-foreground-subtle">0</span>
        ),
      sortValue: (row) => row.deviceCount,
    },
    {
      key: 'actions',
      mobile: 'keep',
      header: '',
      align: 'right',
      width: 'w-12',
      notSortableReason: t('areas.tree.actionsNotSortable', 'Actions are not data.'),
      render: (row, _index, table) => (
        <KebabMenu
          title={t('areas.tree.actionsFor', {
            name: row.area.name,
            defaultValue: 'Actions for {{name}}',
          })}
          items={[
            {
              id: 'add-child',
              label: t('areas.tree.addInside', 'Add area inside'),
              icon: Plus,
              onClick: () => onAddChild(row.area),
            },
            {
              id: 'edit',
              label: t('areas.tree.edit', 'Edit'),
              icon: Pencil,
              onClick: () => onEdit(row.area),
            },
            {
              id: 'delete',
              label: t('common.delete', 'Delete'),
              icon: Trash2,
              onClick: () => {
                void table.destructive(row, {
                  title: t('areas.delete.title', 'Delete area'),
                  message: areaDeleteMessage(
                    t,
                    row.area.name,
                    areaDeleteImpact(areas, allDevices, row.area.id),
                  ),
                  confirmLabel: t('common.delete', 'Delete'),
                  run: () => onDelete(row.area),
                })
              },
            },
          ]}
        />
      ),
    },
  ]

  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(row) => row.area.id}
      maxBodyHeight={TABLE_SCROLL_MAX_H}
      minWidthPx={320}
      emptyMessage={t(
        'areas.tree.empty',
        'No areas yet. Add Home, then the floors and rooms inside it.',
      )}
      onRowClick={(row) => onSelect(row.area.id)}
      rowClassName={(row) => (row.area.id === selectedId ? 'bg-primary/10' : undefined)}
    />
  )
}
