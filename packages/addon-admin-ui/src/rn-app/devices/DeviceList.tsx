/**
 * DeviceList — every device the hub knows: search, the kind / status / node filters, and one row per
 * device. With nothing searched or filtered the list holds the devices that have no parent, and a
 * device with children says how many (they are on its own screen); a search or a filter looks through
 * every device, children included, and a child row names its parent.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import {
  DataListRow,
  EmptyState,
  FilterChips,
  SearchField,
  Section,
  StatusPill,
  matchesQuery,
  type DataListRowBadge,
  type FilterChipOption,
} from '@dominevo/viewer-kit'
import { Note, ReadErrorRow, ReadGate } from '../shared/AdminUi.js'
import { SPACING } from '../shared/admin-tokens.js'
import { BAR_GLYPH, deviceKindGlyph } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useAddonLogos, type AddonLogoFor } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import type { DevicesData } from './devices-api.js'
import {
  childrenByParent,
  deviceNodeLabels,
  deviceStatus,
  filterDevices,
  filtersActive,
  kindLabel,
  kindOptions,
  nodeOptions,
  statusesPresent,
  topLevelDevices,
  NO_FILTERS,
  type DeviceFilters,
  type DeviceStatus,
} from './devices-model.js'
import type { DeviceNodes, DeviceRow, NodeNames } from './devices-schemas.js'

export interface DeviceListProps {
  readonly data: DevicesData
  readonly filters: DeviceFilters
  readonly onFilters: (filters: DeviceFilters) => void
  readonly onOpen: (deviceId: number) => void
}

/** A device's status as a pill. A device switched off reads "Disabled", never "Offline". */
export function DeviceStatusPill({
  status,
  size,
}: {
  readonly status: DeviceStatus
  readonly size?: 'sm' | 'md'
}): React.JSX.Element {
  const t = useAdminT()
  return (
    <StatusPill
      status={status === 'online' ? 'online' : 'offline'}
      label={t(`devices.status.${status}`)}
      size={size}
    />
  )
}

/** One filter group; a group with a single option filters nothing and is not drawn. */
function ChipGroup({
  options,
  selected,
  onChange,
}: {
  readonly options: readonly FilterChipOption[]
  readonly selected: readonly string[]
  readonly onChange: (selected: readonly string[]) => void
}): React.JSX.Element | null {
  if (options.length < 2) return null
  return <FilterChips options={options} selected={selected} onChange={onChange} />
}

export interface RowContext {
  readonly t: Translate
  readonly all: readonly DeviceRow[]
  readonly children: ReadonlyMap<number, readonly DeviceRow[]>
  readonly nodes: DeviceNodes | null
  readonly nodeNames: NodeNames | null
  /** A flat result names each child's parent; the top-level list has none to name. */
  readonly flat: boolean
  readonly onOpen: (deviceId: number) => void
  /** The provider logo of a row; absent = the kind's glyph alone. */
  readonly logoFor?: AddonLogoFor
}

function rowBadges(device: DeviceRow, ctx: RowContext): readonly DataListRowBadge[] | undefined {
  const badges: DataListRowBadge[] = []
  const count = ctx.children.get(device.id)?.length ?? 0
  if (count > 0) badges.push({ label: ctx.t('devices.list.children', { count }) })
  if (ctx.flat && device.parentDeviceId !== null) {
    const parent = ctx.all.find((d) => d.id === device.parentDeviceId)
    if (parent !== undefined)
      badges.push({
        label: ctx.t('devices.list.partOf', { parent: parent.name }),
        muted: true,
      })
  }
  return badges.length === 0 ? undefined : badges
}

export function DeviceRowView({
  device,
  ctx,
}: {
  readonly device: DeviceRow
  readonly ctx: RowContext
}): React.JSX.Element {
  const status = deviceStatus(device)
  const nodes = deviceNodeLabels(device.id, ctx.nodes, ctx.nodeNames) ?? []
  const glyph = deviceKindGlyph(device.type)
  return (
    <DataListRow
      title={device.name}
      thumbnail={ctx.logoFor === undefined ? { glyph } : ctx.logoFor(device.addonId, glyph)}
      subtitle={device.location ?? undefined}
      values={[kindLabel(device.type), ...(nodes.length === 0 ? [] : [nodes.join(', ')])]}
      badges={rowBadges(device, ctx)}
      trailing={<DeviceStatusPill status={status} size="sm" />}
      dimmed={status === 'disabled'}
      onPress={() => ctx.onOpen(device.id)}
    />
  )
}

export function DeviceList({
  data,
  filters,
  onFilters,
  onOpen,
}: DeviceListProps): React.JSX.Element {
  const t = useAdminT()
  const nodes = known(data.nodes.state)
  const nodeNames = known(data.nodeNames.state)
  const logoFor = useAddonLogos()
  return (
    <ReadGate read={data.devices} label={t('devices.title')} skeletons={4}>
      {(devices) => {
        if (devices.length === 0) {
          return (
            <EmptyState
              icon={BAR_GLYPH.devices}
              title={t('devices.list.emptyTitle')}
              body={t('devices.list.emptyBody')}
            />
          )
        }
        const flat = filtersActive(filters)
        const rows = flat
          ? filterDevices(devices, filters, nodes, matchesQuery)
          : topLevelDevices(devices)
        const ctx: RowContext = {
          t,
          all: devices,
          children: childrenByParent(devices),
          nodes,
          nodeNames,
          flat,
          onOpen,
          logoFor,
        }
        const statusOptions = statusesPresent(devices).map((status) => ({
          id: status,
          label: t(`devices.status.${status}`),
        }))
        return (
          <>
            <View style={styles.filters}>
              <SearchField
                value={filters.query}
                onChange={(query) => onFilters({ ...filters, query })}
                placeholder={t('devices.list.search')}
              />
              <ChipGroup
                options={statusOptions}
                selected={filters.statuses}
                onChange={(statuses) => onFilters({ ...filters, statuses })}
              />
              <ChipGroup
                options={kindOptions(devices)}
                selected={filters.kinds}
                onChange={(kinds) => onFilters({ ...filters, kinds })}
              />
              <ChipGroup
                options={nodeOptions(devices, nodes, nodeNames)}
                selected={filters.nodeIds}
                onChange={(nodeIds) => onFilters({ ...filters, nodeIds })}
              />
            </View>
            {data.nodes.state.status === 'error' ? (
              <ReadErrorRow label={t('devices.list.nodes')} onRetry={data.nodes.reload} />
            ) : null}
            {rows.length === 0 ? (
              <EmptyState
                icon={BAR_GLYPH.search}
                title={t('devices.list.noMatchTitle')}
                body={t('devices.list.noMatchBody')}
                action={{
                  label: t('devices.list.clearFilters'),
                  onPress: () => onFilters(NO_FILTERS),
                }}
              />
            ) : (
              <>
                <Note>
                  {flat
                    ? t('devices.list.matching', {
                        count: rows.length,
                        total: devices.length,
                      })
                    : t('devices.list.count', { count: devices.length })}
                </Note>
                <Section>
                  {rows.map((device) => (
                    <DeviceRowView key={device.id} device={device} ctx={ctx} />
                  ))}
                </Section>
              </>
            )}
          </>
        )
      }}
    </ReadGate>
  )
}

const styles = StyleSheet.create({
  filters: { gap: SPACING.md },
})
