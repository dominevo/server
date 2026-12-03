/**
 * Everything with no room, as a TABLE — the shared `DataTable`, not a `<ul>`.
 *
 * Measured on the real fleet: the old flat list rendered 568 rows, 494 of them
 * accessories whose parent is itself unassigned. Those follow their parent
 * through the server's `setLocation` cascade, so this surface shows only the 74
 * top-level rows and tells each one, BEFORE the tap, how many devices go with
 * it ("accessories in tow"). A row that hid the cascade would be a row the
 * operator cannot audit.
 *
 * Two assignment paths on purpose, because there are two jobs:
 *   - the inline select fixes ONE row;
 *   - the checkboxes + selection bar do a first population, which is what the
 *     74 of today actually are.
 *
 * The table filters ITSELF (search + type chips) — the page has no filter of
 * its own, so this one narrows nothing but these rows. And the filter touches
 * only what is DRAWN: the follower count is read from `fleet`, whole, because
 * the server cascade does not know about the search box.
 */
import {
  Badge,
  Button,
  DeviceName,
  DeviceTable,
  Select,
  TEXT_HINT,
  TEXT_SECTION_LABEL,
  resolveDeviceLabel,
  type SelectOption,
  useDeviceNameIndex,
  useDeviceNameNouns,
  type DataColumn,
  type DeviceTableColumnSpec,
} from '@dominevo/ui-library'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import {
  cascadeFollowerCount,
  siteDeviceFields,
  unregisteredLocationOf,
  type SiteDevice,
} from './site-locations'

export interface UnassignedTableProps {
  /** The rows to render — top-level only (see `topLevelUnassigned`). */
  readonly rows: readonly SiteDevice[]
  /**
   * The WHOLE fleet, unfiltered. The follower count is read from here, never
   * from `rows`: the cascade ignores the operator's search filter, so counting
   * over a filtered slice would understate what a tap moves.
   */
  readonly fleet: readonly SiteDevice[]
  readonly locations: readonly string[]
  readonly busy: boolean
  readonly emptyMessage: string
  /** One call for one row and for a bulk selection alike. */
  readonly onAssign: (deviceIds: readonly number[], location: string) => void
}

export function UnassignedTable({
  rows,
  fleet,
  locations,
  busy,
  emptyMessage,
  onAssign,
}: UnassignedTableProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const nameIndex = useDeviceNameIndex()
  const nouns = useDeviceNameNouns()
  const labelOf = useCallback(
    (device: SiteDevice): string =>
      nameIndex === null
        ? device.name
        : resolveDeviceLabel(siteDeviceFields(device), 'compact', nameIndex, nouns),
    [nameIndex, nouns],
  )
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [bulkLocation, setBulkLocation] = useState('')
  // The rows the table draws (filtered; this table does not page). A selection
  // that survived a filter change would assign devices the operator can no
  // longer see, so only what is on screen can be acted on.
  const [visible, setVisible] = useState<readonly SiteDevice[]>(rows)
  const selectedIds = useMemo(
    () => visible.filter((row) => selected.has(String(row.id))).map((row) => row.id),
    [visible, selected],
  )

  // Over `rows` (every top-level roomless device) from `fleet` (everything):
  // the filter is NOT an input here. A count that followed the filter would
  // say 0 for a camera whose siren the search happened to hide, and the tap
  // would still move the siren.
  const followers = useMemo(() => {
    const counts = new Map<number, number>()
    for (const row of rows) counts.set(row.id, cascadeFollowerCount(fleet, row.id))
    return counts
  }, [rows, fleet])

  const selectedFollowers = selectedIds.reduce((sum, id) => sum + (followers.get(id) ?? 0), 0)

  const commitBulk = (): void => {
    if (bulkLocation.length === 0 || selectedIds.length === 0) return
    onAssign(selectedIds, bulkLocation)
    setSelected(new Set())
    setBulkLocation('')
  }

  const locationOptions: SelectOption[] = locations.map((loc) => ({ value: loc, label: loc }))

  const columns: readonly DeviceTableColumnSpec<SiteDevice>[] = [
    'name',
    'status',
    'type',
    followersColumn(
      t('locations.unassignedTable.accessoriesInTow', 'Accessories in tow'),
      followers,
    ),
    assignColumn({
      header: t('locations.unassignedTable.assignTo', 'Assign to'),
      busy: busy || locations.length === 0,
      options: locationOptions,
      labelFor: (device) =>
        t('locations.unassignedTable.locationFor', 'Location for {{name}}', {
          name: labelOf(device),
        }),
      onAssign,
    }),
  ]

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className={TEXT_SECTION_LABEL}>
          {t('locations.unassignedTable.notInARoom', 'Not in a room')}
        </h2>
        <p className={TEXT_HINT}>
          {t(
            'locations.unassignedTable.topLevelDevicesOnlyAccessories',
            'Top-level devices only — accessories move with their parent.',
          )}
        </p>
      </header>

      {selectedIds.length > 0 && (
        <div
          role="group"
          aria-label={t('locations.unassignedTable.bulkAssignment', 'Bulk assignment')}
          className="flex flex-wrap items-center gap-2 rounded border border-primary/40 bg-primary/5 px-2 py-1.5"
        >
          <span className="text-xs text-foreground">
            {t('locations.unassignedTable.selected', { count: selectedIds.length })}
            {selectedFollowers > 0 &&
              ` · ${t('locations.unassignedTable.accessoriesInTowCount', { count: selectedFollowers })}`}
          </span>
          <Select
            aria-label={t(
              'locations.unassignedTable.assignSelectedDevicesTo',
              'Assign selected devices to',
            )}
            value={bulkLocation}
            onChange={(e) => setBulkLocation(e.target.value)}
            className="w-auto min-w-[10rem]"
            options={[
              { value: '', label: t('locations.unassignedTable.assignTo2', 'Assign to…') },
              ...locationOptions,
            ]}
          />
          <Button
            type="button"
            size="sm"
            onClick={commitBulk}
            disabled={busy || bulkLocation.length === 0}
          >
            {t('locations.unassignedTable.assign', 'Assign')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            {t('locations.unassignedTable.clear', 'Clear')}
          </Button>
        </div>
      )}

      <DeviceTable<SiteDevice>
        rows={rows}
        columns={columns}
        onNavigate={navigate}
        selection={{
          selected,
          onChange: setSelected,
          rowLabel: (row) =>
            t('locations.unassignedTable.select', 'Select {{name}}', { name: row.name }),
        }}
        onVisibleRowsChange={setVisible}
        renderName={(device) => <DeviceName device={siteDeviceFields(device)} form="compact" />}
        renderNameExtra={(device) => {
          const ghost = unregisteredLocationOf(device, locations)
          // The room exists on the row and nowhere else — say so instead of
          // letting the device drop off the page.
          return ghost === null ? null : (
            <Badge variant="warning">
              {t('locations.unassignedTable.unknownRoom', { room: ghost })}
            </Badge>
          )
        }}
        searchLabel={t('locations.unassigned.searchLabel')}
        searchPlaceholder={t('locations.filter.searchPlaceholder')}
        // "Nothing matches" and "everything has a room" are different news,
        // and only the second is good.
        noMatchMessage={t('locations.filter.noMatch')}
        emptyMessage={emptyMessage}
      />
    </section>
  )
}

function followersColumn(
  header: string,
  followers: ReadonlyMap<number, number>,
): DataColumn<SiteDevice> {
  return {
    mobile: 'hidden',
    key: 'followers',
    header,
    align: 'right',
    sortValue: (device) => followers.get(device.id) ?? 0,
    render: (device) => (
      <span className="tabular-nums text-xs text-foreground-muted">
        {followers.get(device.id) ?? 0}
      </span>
    ),
  }
}

interface AssignColumnArgs {
  readonly header: string
  readonly busy: boolean
  readonly options: readonly SelectOption[]
  readonly labelFor: (device: SiteDevice) => string
  readonly onAssign: (deviceIds: readonly number[], location: string) => void
}

function assignColumn({
  header,
  busy,
  options,
  labelFor,
  onAssign,
}: AssignColumnArgs): DataColumn<SiteDevice> {
  return {
    mobile: 'keep',
    key: 'assign',
    header,
    align: 'right',
    notSortableReason: 'This column is a control, not a value.',
    render: (device) => (
      <Select
        aria-label={labelFor(device)}
        value=""
        disabled={busy}
        onChange={(e) => {
          const value = e.target.value
          if (value.length === 0) return
          onAssign([device.id], value)
        }}
        className="max-w-[11rem]"
        options={[{ value: '', label: '—' }, ...options]}
      />
    ),
  }
}
