/**
 * One room, as a card whose MEMBER list is always visible — a `DataTable`,
 * like every other list of devices, so the filter bar and the column model are
 * the shared ones (an operator asked for exactly that: "sempre datatable se
 * possibile per avere i filtri già pronti" [always a datatable if possible, to have the filters ready]). The nesting the table cannot
 * express is decided in `location-card-rows.ts`, as a flat row list.
 *
 * The member list is the information: an operator asking "what is in the
 * Hall" wants the names, and a number that says `6` costs a click to answer
 * the actual question. That still holds for members.
 *
 * Their ACCESSORIES do not follow the same rule and are collapsed by default.
 * A container's children are its battery reading, its temperature, its "last
 * seen" and its identify button — one door contact produced five lines. Ten of
 * fifteen rows under camera 104 were exactly this. The count on the toggle
 * answers "does this device have companions" without spending the room.
 *
 * An EMPTY room still renders, with an explicit empty state. A card that
 * disappeared when it held nothing would be a room nobody could ever assign
 * anything to — the one moment the card matters most.
 *
 * The member list filters ITSELF (search + type chips), independently of the
 * unassigned table below and of every other room. The search also matches a
 * member's collapsed accessories: typing "batteria" must find the door
 * contact that carries it, or the collapse above costs the operator the
 * search too.
 */
import type { IconKey, SiteZone } from '@dominevo/types'
import { devicePath } from '@dominevo/types'
import {
  Button,
  DeviceName,
  DeviceNameCell,
  DeviceTable,
  IconButton,
  Input,
  KebabMenu,
  SECTION_CARD,
  SECTION_HEADER,
  useDeviceLabel,
  type DataColumn,
  type DeviceTableColumnSpec,
  type DeviceTableTreeApi,
  type KebabMenuItem,
} from '@dominevo/ui-library'
import { ChevronDown, ChevronRight, Pencil, RefreshCw, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { DeviceReachCell } from './device-glyphs'
import { LocationDescriptionField } from './LocationDescriptionField'
import { LocationZoneField } from './LocationZoneField'
import { LocationIconPicker } from './LocationIconPicker'
import { locationCardRows } from './location-card-rows'
import { siteDeviceFields, type SiteDevice } from './site-locations'

export interface LocationCardProps {
  readonly name: string
  /** Rows that get their own line here — accessories nest under their parent. */
  readonly members: readonly SiteDevice[]
  /** The fleet the nested accessories are read from. */
  readonly devices: readonly SiteDevice[]
  readonly busy: boolean
  /** The room's chosen icon, or `null` when it has none. `null` is NOT the
   *  fallback pin — the picker draws the pin for both, but only one of the two
   *  is a choice, and clearing has to stay reachable. */
  readonly icon: IconKey | null
  /** What the room LOOKS like, for the AI. `null` when nobody wrote one — and
   *  that is not the same as an empty string reaching the model. */
  readonly description: string | null
  readonly onRename: (to: string) => void | Promise<void>
  readonly onDelete: () => void | Promise<void>
  /** Rebuild this room's cameras' linked-device lists from what the room
   *  contains. Overwrites — see `rebuild-room-links.ts`. */
  readonly onRebuildLinks: () => void | Promise<void>
  /** Open the multi-select picker to assign devices to this room. */
  readonly onAddDevices: () => void
  readonly onPickIcon: (icon: IconKey | null) => void | Promise<void>
  readonly onSaveDescription: (description: string | null) => void | Promise<void>
  /** The zones that exist, and which one this room is in. Empty hides the
   *  control entirely — a select whose only answer is "none" is a question
   *  with no answers. */
  readonly zones: readonly SiteZone[]
  readonly zoneKey: string | null
  readonly onChangeZone: (zone: string | null) => void | Promise<void>
}

export function LocationCard({
  name,
  members,
  devices,
  busy,
  icon,
  description,
  onRename,
  onDelete,
  onRebuildLinks,
  onAddDevices,
  onPickIcon,
  onSaveDescription,
  zones,
  zoneKey,
  onChangeZone,
}: LocationCardProps) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)

  const navigate = useNavigate()

  // The members and, under each, the accessories it carries. The table's tree
  // keeps an accessory under its member and a search never opens one.
  const rows = useMemo(() => locationCardRows(members, devices), [members, devices])
  // A search finds through the collapse: a member matches on its accessories'
  // names and an accessory on its member's, so "batteria" finds the door
  // contact that carries it and a member's name keeps its accessories listed.
  const extraSearchText = useMemo(() => {
    const byId = new Map(rows.map((row) => [row.id, row]))
    return (row: SiteDevice): readonly string[] => {
      const parent = row.parentDeviceId === null ? undefined : byId.get(row.parentDeviceId)
      if (parent !== undefined) return [parent.name]
      return rows.filter((r) => r.parentDeviceId === row.id).map((r) => r.name)
    }
  }, [rows])

  const columns: readonly DeviceTableColumnSpec<SiteDevice>[] = [
    (tree) => memberColumn(t('locations.columns.device'), tree, navigate),
    'type',
    'status',
  ]

  const cancelRename = (): void => {
    setDraft(name)
    setEditing(false)
  }

  const commitRename = async (): Promise<void> => {
    const next = draft.trim()
    if (next.length === 0 || next === name) {
      cancelRename()
      return
    }
    await onRename(next)
    setEditing(false)
  }

  const menuItems: readonly KebabMenuItem[] = [
    {
      id: 'rename',
      label: t('locations.locationCard.rename', 'Rename'),
      icon: Pencil,
      disabled: busy,
      onClick: () => {
        setDraft(name)
        setEditing(true)
      },
    },
    {
      id: 'rebuild-links',
      label: t('locations.locationCard.rebuildLinkedDevices', 'Rebuild linked devices'),
      icon: RefreshCw,
      separatorBefore: true,
      disabled: busy,
      onClick: () => void onRebuildLinks(),
    },
    {
      id: 'delete',
      label: t('common.delete', 'Delete'),
      icon: Trash2,
      danger: true,
      separatorBefore: true,
      disabled: busy,
      onClick: () => void onDelete(),
    },
  ]

  return (
    <section className={`min-w-0 ${SECTION_CARD}`}>
      <header className={`${SECTION_HEADER} flex min-h-9 items-center gap-1.5`}>
        <LocationIconPicker name={name} icon={icon} busy={busy} onPick={onPickIcon} />
        {editing ? (
          <>
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRename()
                if (e.key === 'Escape') cancelRename()
              }}
              aria-label={t('locations.locationCard.rename2', 'Rename {{name}}', { name })}
              className="min-w-0 flex-1"
              autoFocus
            />
            <Button type="button" size="sm" onClick={() => void commitRename()}>
              {t('common.save', 'Save')}
            </Button>
            <IconButton
              type="button"
              variant="ghost"
              icon={X}
              onClick={cancelRename}
              aria-label={t('locations.locationCard.cancelRename', 'Cancel rename')}
            />
          </>
        ) : (
          <>
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              {name}
            </h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={onAddDevices}
              aria-label={t('locations.room.addTo', { room: name })}
            >
              {t('locations.room.add')}
            </Button>
            <KebabMenu
              items={menuItems}
              title={t('locations.locationCard.actionsFor', 'Actions for {{name}}', { name })}
              triggerClassName="p-1"
            />
          </>
        )}
      </header>
      <LocationZoneField
        name={name}
        zones={zones}
        zoneKey={zoneKey}
        busy={busy}
        onChange={onChangeZone}
      />
      <LocationDescriptionField
        name={name}
        description={description}
        busy={busy}
        onSave={onSaveDescription}
      />
      {members.length === 0 ? (
        <p className="px-3 py-3 text-xs text-foreground-subtle sm:px-4">
          {t(
            'locations.locationCard.nothingHereYetAssignA',
            'Nothing here yet — assign a device from the table below.',
          )}
        </p>
      ) : (
        <div className="px-3 py-1.5 sm:px-4 sm:py-2">
          <DeviceTable<SiteDevice>
            rows={rows}
            columns={columns}
            onNavigate={navigate}
            bordered={false}
            extraSearchText={extraSearchText}
            tree={{
              renderChildren: (parent, children) => (
                <AccessoryRows parent={parent} children={children} navigate={navigate} />
              ),
            }}
            searchLabel={t('locations.room.searchLabel', { room: name })}
            searchPlaceholder={t('locations.filter.searchPlaceholder')}
            noMatchMessage={t('locations.filter.noMatch')}
          />
        </div>
      )}
    </section>
  )
}

/** The name column: the chevron that opens a member's accessories, then the device link. */
function memberColumn(
  header: string,
  tree: DeviceTableTreeApi<SiteDevice>,
  navigate: (path: string) => void,
): DataColumn<SiteDevice> {
  return {
    mobile: 'primary',
    key: 'name',
    header,
    sortValue: (row) => row.name.toLowerCase(),
    render: (row) => <MemberCell row={row} tree={tree} navigate={navigate} />,
  }
}

interface MemberCellProps {
  readonly row: SiteDevice
  readonly tree: DeviceTableTreeApi<SiteDevice>
  readonly navigate: (path: string) => void
}

function MemberCell({ row, tree, navigate }: MemberCellProps) {
  const { t } = useTranslation()
  const accessories = tree.childrenOf(row)
  const open = tree.isOpen(row)
  const label = useDeviceLabel(siteDeviceFields(row), 'compact')
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {accessories.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          onClick={() => tree.toggle(row)}
          aria-expanded={open}
          aria-label={t(
            open
              ? 'locations.locationCard.collapseAccessories'
              : 'locations.locationCard.expandAccessories',
            { count: accessories.length, name: label },
          )}
          className="h-auto shrink-0 gap-0.5 p-0.5 text-foreground-subtle hover:text-foreground"
        >
          <Chevron className="h-3 w-3" />
          <span className="text-caption tabular-nums">{accessories.length}</span>
        </Button>
      ) : (
        // Keeps the name column aligned whether or not a device has companions.
        <span aria-hidden="true" className="w-[1.35rem] shrink-0" />
      )}
      <DeviceNameCell
        row={row}
        href={devicePath(row.id)}
        navigate={navigate}
        linked
        label={<DeviceName device={siteDeviceFields(row)} form="compact" />}
      />
    </span>
  )
}

interface AccessoryRowsProps {
  readonly parent: SiteDevice
  readonly children: readonly SiteDevice[]
  readonly navigate: (path: string) => void
}

/** The accessories under an opened member, one line each, indented under it. */
function AccessoryRows({ parent, children, navigate }: AccessoryRowsProps) {
  return (
    <ul className="divide-y divide-border-subtle/40">
      {children.map((device) => (
        <li key={device.id} className="flex items-center gap-1.5 py-1 pl-8 pr-2 text-xs">
          <span aria-hidden="true" className="text-caption text-foreground-subtle">
            └
          </span>
          <DeviceNameCell
            row={device}
            href={devicePath(device.id)}
            navigate={navigate}
            linked
            label={
              <DeviceName
                device={siteDeviceFields(device)}
                form="nested"
                parent={siteDeviceFields(parent)}
              />
            }
          />
          <span className="ml-auto shrink-0">
            <DeviceReachCell device={device} />
          </span>
        </li>
      ))}
    </ul>
  )
}
