/**
 * SelectorDevicePickerSheet — the device picker drawn by the viewer's kit `Selector` (host API 14):
 * a sheet on a phone, a card on a regular window, rows windowed from 60 up, "Select all" over what
 * the search leaves and per group. Groups are (type, room); the node and package pickers pass their
 * own `groupTitle`. Ids (numbers or strings) travel as the option value and come back through a
 * lookup; a selected id the list does not hold stays in the value.
 *
 * The search (name, room, type, detail, id), the Type / Area / Location chips, "Reset filters" and
 * the "x of y shown" count are `DeviceFilterBar` in the selector's toolbar; the filters narrow the
 * groups and Select all acts on what they leave. A selected device they hide stays and is counted.
 *
 * A tick moves the value at once (the editor it sits in has its own Save); a single choice commits
 * and closes.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme, type KitSelectorProps } from '@dominevo/viewer-kit'

import { useNcT } from '../use-nc-t.js'
import { PICKER_NO_AREAS, PICKER_NO_FILTERS, type PickerFilters, type PickerId, type PickerItem } from '../form/device-picker-model.js'
import { SPACING } from '../nc-tokens.js'
import { DeviceFilterBar } from './DeviceFilterBar.js'
import { idsAfterSelection, pickerViewOf, selectorGroupsOf } from './device-selector-model.js'
import { pickSingle } from '../form/single-pick.js'
import type { DevicePickerSheetProps } from './LegacyDevicePickerSheet.js'

const UI = 'v2.nc.devicePicker'

/** The kit's selector component, as `kit-extras.ts` resolved it (never undefined here). */
export type KitSelectorComponent = (props: KitSelectorProps) => React.ReactElement | null

export function SelectorDevicePickerSheet<Id extends PickerId = number>({
  selector: Selector,
  title,
  devices,
  state,
  value,
  onChange,
  groupTitle,
  unavailableLabel,
  searchLabel,
  noMatchesLabel,
  single = false,
  onClose,
}: DevicePickerSheetProps<Id> & { readonly selector: KitSelectorComponent }): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  // The sheet is mounted only while open, so the filters start clean each time.
  const [filters, setFilters] = useState<PickerFilters>(PICKER_NO_FILTERS)
  const answered = state === 'answered' && devices !== undefined
  const source: NonNullable<KitSelectorProps['state']> = state === 'failed' ? 'failed' : answered ? 'ready' : 'loading'
  const list = useMemo((): readonly PickerItem<Id>[] => devices ?? [], [devices])
  const view = useMemo(() => pickerViewOf(list, filters, value), [list, filters, value])
  const { matches } = view

  const { groups, byValue } = useMemo(
    () =>
      selectorGroupsOf(matches, (group) =>
        groupTitle !== undefined
          ? groupTitle(group)
          : `${group.type ?? t(`${UI}.noType`)} · ${group.location ?? t(`${UI}.noRoom`)}`,
      ),
    [matches, groupTitle, t],
  )

  const noMatches = noMatchesLabel ?? t(`${UI}.noMatches`)
  const toolbar = answered ? (
    <View>
      <DeviceFilterBar
        filters={filters}
        onFiltersChange={setFilters}
        typeOptions={view.typeOptions}
        areaOptions={view.areaOptions}
        locationOptions={[]}
        areas={PICKER_NO_AREAS}
        searchPlaceholder={searchLabel ?? t(`${UI}.search`)}
      />
      <Text style={[styles.hint, { color: colors.foregroundSubtle }]}>
        {t(`${UI}.shown`, { shown: matches.length, total: list.length, selected: value.length })}
      </Text>
    </View>
  ) : undefined
  const footer =
    view.hiddenSelected > 0 ? (
      <Text testID="picker-hidden-selected" style={[styles.hint, { color: colors.foregroundSubtle }]}>
        {t(`${UI}.hiddenSelected`, { count: view.hiddenSelected })}
      </Text>
    ) : undefined

  const common = {
    label: title,
    groups,
    state: source,
    trigger: 'none' as const,
    open: true,
    // The filter bar is the search; the selector's own box would be a second one.
    searchable: false,
    // Big groups start folded, as the sheet always did; a running search or a tick opens one.
    collapsible: true,
    searching: filters.query.trim() !== '',
    onOpenChange: (open: boolean): void => {
      if (!open) onClose()
    },
    testID: 'device-picker',
    labelOverrides: {
      failed: unavailableLabel ?? t('v2.nc.rules.editor.devicesUnavailable'),
      noMatches,
    },
    ...(list.length > 0 && matches.length === 0 ? { emptyMessage: noMatches } : {}),
    ...(toolbar !== undefined ? { toolbar } : {}),
    ...(footer !== undefined ? { footer } : {}),
  }

  return single ? (
    <Selector
      {...common}
      kind="single"
      value={value.length > 0 ? String(value[0]) : null}
      onChange={(next) => {
        const id = byValue.get(next)
        if (id !== undefined) onChange(pickSingle(id))
      }}
    />
  ) : (
    <Selector
      {...common}
      kind="multi"
      emptyMeans="none"
      selectAll
      value={value.map(String).filter((text) => byValue.has(text))}
      onChange={(next) => onChange(idsAfterSelection(value, next, byValue))}
    />
  )
}

const styles = StyleSheet.create({
  hint: { fontSize: 12, lineHeight: 17, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.sm },
})
