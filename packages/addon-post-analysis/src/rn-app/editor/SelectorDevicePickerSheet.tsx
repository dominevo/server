/**
 * SelectorDevicePickerSheet — the device picker drawn by the viewer's kit `Selector` (host API 14):
 * a sheet on a phone, a card on a regular window, rows windowed from 60 up, "Select all" over what
 * the search leaves and per group. Groups are (type, room); the node and package pickers pass their
 * own `groupTitle`. Ids (numbers or strings) travel as the option value and come back through a
 * lookup; a selected id the list does not hold stays in the value.
 *
 * A tick moves the value at once (the editor it sits in has its own Save); a single choice commits
 * and closes.
 */
import React, { useMemo } from 'react'
import type { KitSelectorProps } from '@dominevo/viewer-kit'

import { useNcT } from '../use-nc-t.js'
import type { PickerId } from '../form/device-picker-model.js'
import { idsAfterSelection, selectorGroupsOf } from './device-selector-model.js'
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
  const answered = state === 'answered' && devices !== undefined
  const source: NonNullable<KitSelectorProps['state']> = state === 'failed' ? 'failed' : answered ? 'ready' : 'loading'

  const { groups, byValue } = useMemo(
    () =>
      selectorGroupsOf(devices ?? [], (group) =>
        groupTitle !== undefined
          ? groupTitle(group)
          : `${group.type ?? t(`${UI}.noType`)} · ${group.location ?? t(`${UI}.noRoom`)}`,
      ),
    [devices, groupTitle, t],
  )

  const common = {
    label: title,
    groups,
    state: source,
    trigger: 'none' as const,
    open: true,
    onOpenChange: (open: boolean): void => {
      if (!open) onClose()
    },
    testID: 'device-picker',
    labelOverrides: {
      failed: unavailableLabel ?? t('v2.nc.rules.editor.devicesUnavailable'),
      noMatches: noMatchesLabel ?? t(`${UI}.noMatches`),
      searchPlaceholder: searchLabel ?? t(`${UI}.search`),
    },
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
      value={value.map(String)}
      onChange={(next) => onChange(idsAfterSelection(value, next, byValue))}
    />
  )
}
