/**
 * One arm mode's sensor table: what each opening reads NOW, whether the arm check looks at it, and the switch
 * that says whether it blocks arming. The app's counterpart of the viewer's own sensor table.
 *
 * What a row says and what its switch writes is decided in `form/alarm-sensor-table-model.ts`; this file only
 * draws it.
 *
 *  - Each sensor is a kit `ToggleRow` (its switch is the "blocks arming" switch) inside the mode's `Section`;
 *    the filter bar is the shared `DeviceFilterBar`; a long list is paged with "Show more".
 *  - The switch ON means "blocks arming". A press sends ONE edit for ONE device (`onSwitch`): the page owns the
 *    write and refuses a second one while one is in flight, said by name.
 *  - D315: a state cell says "Checking…" until the sensors read ANSWERED; "closed" is only ever a reading. The
 *    area is named only from an ANSWERED areas read, never "No area".
 *  - A sensor no rule of the mode covers is not a row, unless the mode's non-blocking list still holds it:
 *    drawn muted and labelled, its switch usable, so the stored entry can be removed (D49).
 *  - D49: a listed id the device list no longer holds is still a row ("Removed"), so it can be switched off.
 */
import React, { useMemo, useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import type { AlarmArmMode } from '@dominevo/types'
import { DeviceFilterBar } from './editor/DeviceFilterBar.js'
import { ActionButton } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import type { Translate } from './i18n/index.js'
import {
  type AlarmCoverageCell,
  type AlarmSensorCell,
  type AlarmSensorRow,
  type AlarmSwitchWrite,
} from './form/alarm-sensor-table-model.js'
import {
  applyPickerFilters,
  flattenPickerGrouping,
  groupPickerDevicesBy,
  pageRows,
  pickerFacetOptions,
  PICKER_NO_FILTERS,
  PICKER_PAGE_SIZE,
  type PickerAreasRead,
  type PickerFilters,
  type PickerGroupHeading,
} from './form/device-picker-model.js'
import { deviceTypeLabel, deviceTypeLabelKey } from './form/rule-editor.js'

const UI = 'v2.nc.alarm.table'

export interface AlarmSensorTableProps {
  readonly mode: AlarmArmMode
  readonly rows: readonly AlarmSensorRow[]
  /** The write in flight anywhere on the page (one at a time across modes). */
  readonly inFlight: AlarmSwitchWrite | null
  readonly onSwitch: (row: AlarmSensorRow, kind: 'blocks' | 'secureOnArm', nextValue: boolean) => void
  readonly areas: PickerAreasRead
  readonly disabled: boolean
}

/** "Piano terra · Sala": the area only from an ANSWERED areas read (D315); the location alone otherwise; null for a device with neither. */
export function areaLocationLabel(
  device: { readonly location?: string | null; readonly areaId?: string | null },
  areas: PickerAreasRead,
): string | null {
  const place = device.location?.trim() ?? ''
  if (areas.state === 'answered' && device.areaId != null) {
    const own = areas.path(device.areaId).at(-1)
    if (own !== undefined && own.name !== place) {
      return place === '' ? own.name : `${own.name} · ${place}`
    }
  }
  return place === '' ? null : place
}

function sensorWords(cell: AlarmSensorCell, t: Translate): string {
  switch (cell.kind) {
    case 'checking':
      return t(`${UI}.state.checking`)
    case 'hub-too-old':
      return t(`${UI}.state.hubTooOld`)
    case 'read-failed':
      return t(`${UI}.state.readFailed`, { error: cell.error })
    case 'open':
    case 'closed':
      return cell.offline ? t(`${UI}.state.offline`, { word: cell.word }) : cell.word
    case 'unknown':
      return cell.why === 'not-answered'
        ? t(`${UI}.state.unknownNotAnswered`)
        : cell.why === 'read-failed'
          ? t(`${UI}.state.unknownReadFailed`)
          : t(`${UI}.state.unknownWord`)
    case 'not-opening':
      return t(`${UI}.state.notOpening`)
    case 'removed':
      return t(`${UI}.state.removed`)
  }
}

function coverageWords(row: AlarmSensorRow, t: Translate): string {
  if (row.listedUncovered) return t(`${UI}.coverage.listedUncovered`)
  return coverageCellWords(row.coverage, t)
}

function coverageCellWords(cell: AlarmCoverageCell, t: Translate): string {
  switch (cell.kind) {
    case 'arm-checked':
      return t(`${UI}.coverage.armChecked`)
    case 'arm-checked-skipped':
      return t(`${UI}.coverage.armCheckedSkipped`, { reason: t(`v2.nc.alarm.skipReason.${cell.reason}`) })
    case 'unscoped':
      return t(`${UI}.coverage.unscoped`)
    case 'not-covered':
      return t(`${UI}.coverage.notCovered`)
  }
}

function headingTitle(heading: PickerGroupHeading, t: Translate): string {
  switch (heading.kind) {
    case 'area':
    case 'location':
      return heading.label
    case 'no-area':
      return t('v2.nc.devicePicker.groupBy.noArea')
    case 'no-location':
      return t('v2.nc.devicePicker.groupBy.noLocation')
  }
}

/** The type's words: the catalog's, else the type spelled out. */
function typeWords(type: string, t: Translate): string {
  const key = deviceTypeLabelKey(type)
  const translated = t(key)
  return translated === key ? deviceTypeLabel(type) : translated
}

function stateTone(cell: AlarmSensorCell): 'warning' | 'muted' {
  switch (cell.kind) {
    case 'open':
    case 'read-failed':
    case 'hub-too-old':
    case 'removed':
      return 'warning'
    case 'closed':
    case 'checking':
    case 'unknown':
    case 'not-opening':
      return 'muted'
  }
}

interface SensorRowViewProps {
  readonly props: AlarmSensorTableProps
  readonly row: AlarmSensorRow
  /** No rule or footer follows it inside the card: drop the hairline. */
  readonly last: boolean
}

function SensorRowView({ props, row, last }: SensorRowViewProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const { mode, inFlight, onSwitch, areas, disabled } = props
  const id = row.device.id
  const muted = row.listedUncovered
  const mine = inFlight !== null && inFlight.mode === mode && inFlight.deviceId === id
  const blocksBusy = mine && inFlight.kind === 'blocks'
  const secureBusy = mine && inFlight.kind === 'secureOnArm'
  const waiting = inFlight !== null && !blocksBusy && !secureBusy
  const type = row.device.type
  const place = [
    areaLocationLabel(row.device, areas),
    type !== undefined && type !== '' ? typeWords(type, t) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')
  const key = `${mode}-${String(id)}`
  const showSecure = row.controllable
  const opacity = muted ? 0.6 : waiting ? 0.5 : undefined
  return (
    <View testID={`alarm-row-${key}`}>
      <ToggleRow
        label={row.device.name}
        {...(place !== '' ? { description: place, descriptionTestID: `alarm-cell-place-${key}` } : {})}
        value={row.blocks}
        // Not `disabled` while another write runs: a press is still answered BY NAME.
        disabled={disabled}
        {...(opacity !== undefined ? { opacity } : {})}
        haptic="action"
        last={!showSecure && last}
        switchTestID={`alarm-switch-blocks-${key}`}
        switchAccessibilityLabel={t(`${UI}.switchLabel`, { name: row.device.name })}
        accessory={blocksBusy ? <ActivityIndicator size="small" color={colors.foregroundSubtle} /> : undefined}
        onValueChange={(next) => onSwitch(row, 'blocks', next)}
        detail={
          <>
            <Text
              testID={`alarm-cell-state-${key}`}
              style={{
                color: stateTone(row.cell) === 'warning' ? colors.warning : colors.foregroundMuted,
                fontSize: TYPOGRAPHY.size.sm,
              }}
            >
              {sensorWords(row.cell, t)}
            </Text>
            <Text
              testID={`alarm-cell-coverage-${key}`}
              style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.xs }}
            >
              {coverageWords(row, t)}
            </Text>
          </>
        }
      />
      {showSecure ? (
        <ToggleRow
          label={t(`${UI}.secureOnArm`)}
          value={row.secureOnArm}
          disabled={disabled}
          {...(opacity !== undefined ? { opacity } : {})}
          haptic="action"
          last={last}
          switchTestID={`alarm-switch-secure-${key}`}
          switchAccessibilityLabel={t(`${UI}.secureSwitchLabel`, { name: row.device.name })}
          accessory={secureBusy ? <ActivityIndicator size="small" color={colors.foregroundSubtle} /> : undefined}
          onValueChange={(next) => onSwitch(row, 'secureOnArm', next)}
        />
      ) : null}
    </View>
  )
}

export function AlarmSensorTable(props: AlarmSensorTableProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const { mode, rows, areas, disabled } = props
  const [filters, setFilters] = useState<PickerFilters>(PICKER_NO_FILTERS)
  const [shown, setShown] = useState(PICKER_PAGE_SIZE)
  const devices = useMemo(() => rows.map((r) => r.device), [rows])
  const matches = useMemo(() => applyPickerFilters(devices, filters, areas), [devices, filters, areas])
  // One list sorted by name, never split by area or room.
  const grouped = useMemo(() => groupPickerDevicesBy(matches, [], 'none', areas), [matches, areas])
  // Every group open: a table is read whole, not folded.
  const flat = useMemo(() => flattenPickerGrouping(grouped, [], new Map(), true), [grouped])
  const rowById = useMemo(() => new Map(rows.map((r) => [r.device.id, r])), [rows])
  const typeOptions = useMemo(() => pickerFacetOptions(devices, 'type', filters.types, areas), [devices, filters.types, areas])
  const areaOptions = useMemo(() => pickerFacetOptions(devices, 'area', filters.areas, areas), [devices, filters.areas, areas])
  const locationOptions = useMemo(
    () => pickerFacetOptions(devices, 'location', filters.locations, areas),
    [devices, filters.locations, areas],
  )
  const page = pageRows(flat, shown)
  const hidden = rows.length - matches.length

  const lastKey = page.rows.at(-1)?.key
  const footerFollows = hidden > 0 || page.remaining > 0
  return (
    <View testID={`alarm-sensors-${mode}`}>
      <View style={{ gap: SPACING.sm, paddingBottom: SPACING.md }}>
        <DeviceFilterBar
          filters={filters}
          onFiltersChange={(next) => {
            setFilters(next)
            setShown(PICKER_PAGE_SIZE)
          }}
          typeOptions={typeOptions}
          areaOptions={areaOptions}
          locationOptions={locationOptions}
          areas={areas}
          searchPlaceholder={t(`${UI}.searchPlaceholder`)}
          disabled={disabled}
        />
        {flat.length === 0 ? (
          <Text
            style={{
              color: colors.foregroundSubtle,
              fontSize: TYPOGRAPHY.size.sm,
              fontStyle: 'italic',
              paddingHorizontal: SPACING.xl,
            }}
          >
            {t(`${UI}.noMatches`)}
          </Text>
        ) : null}
      </View>
      {page.rows.map((r) => {
        if (r.kind === 'header') {
          const heading = r.group.heading
          return (
            <Text
              key={r.key}
              testID="alarm-group-header"
              style={{
                color: colors.foregroundSubtle,
                fontSize: TYPOGRAPHY.size.sm,
                fontWeight: TYPOGRAPHY.weight.medium,
                paddingHorizontal: SPACING.xl,
                paddingVertical: SPACING.sm,
              }}
            >
              {heading === undefined ? r.group.key : headingTitle(heading, t)}
            </Text>
          )
        }
        const row = rowById.get(r.device.id)
        return row === undefined ? null : (
          <SensorRowView key={r.key} props={props} row={row} last={r.key === lastKey && !footerFollows} />
        )
      })}
      {footerFollows ? (
        <View style={{ gap: SPACING.sm, padding: SPACING.xl }}>
          {hidden > 0 ? (
            <Text testID="alarm-rows-hidden" style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.xs }}>
              {t(`${UI}.hidden`, { count: hidden })}
            </Text>
          ) : null}
          {page.remaining > 0 ? (
            <ActionButton
              label={t(`${UI}.showMore`, {
                count: Math.min(page.remaining, PICKER_PAGE_SIZE),
                left: page.remaining,
              })}
              onPress={() => setShown((n) => n + PICKER_PAGE_SIZE)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
