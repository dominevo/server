/**
 * The rule dialog's Devices tab: which devices the rule is restricted to.
 *
 * ONE scope field (D641, D1138): "All | Only these | All except these" over the
 * selection shell — the selection as a tray with a remove on every device, a
 * searchable list grouped by area with one Filters button, scrolling INSIDE its
 * box. The list is the COMPATIBLE devices only: one the rule cannot use is
 * never listed or counted. `conditions.devices` in Only,
 * `conditions.devicesExclude` in Except, nothing in All.
 *
 * **An empty selection means EVERY device**, not none, which is why the tray
 * says so in words instead of showing a count of zero.
 *
 * A selected id the ANSWERED fleet lacks (a deleted device) is a removable
 * "Device #<id> — removed" row, and a failed fleet read draws every selected id
 * by number: without them a rule whose only device was deleted read as "Every
 * device" while it matched nothing. Nothing is dropped from the value on a read
 * (D49); emptying a selection that held devices says the rule now widens to
 * every device.
 */

import { useDeviceScopeItems } from '@dominevo/ui-library'
import { useMemo } from 'react'
import type { PickerDevice } from './device-picker-model'
import type { DeviceListState } from './device-selection'
import type { RuleDeviceOption } from './rule-device-filter'
import type { RuleScopeDraft } from './rule-scope-model'
import { RuleScopeSelector } from './RuleScopeSelector'
import i18n from '../../i18n/index'

/** A rule device as the list draws it — its container is the second line. */
export function pickerDeviceOf(device: RuleDeviceOption): PickerDevice {
  return {
    id: device.id,
    name: device.name,
    type: device.type,
    location: device.location,
    areaId: device.areaId ?? null,
    ...(device.parentName !== undefined ? { detail: device.parentName } : {}),
  }
}

export interface NotificationRuleDeviceScopeProps {
  readonly devices: readonly RuleDeviceOption[]
  readonly scope: RuleScopeDraft<number>
  readonly onChange: (next: RuleScopeDraft<number>) => void
  /** Whether `devices` ANSWERED (D315). */
  readonly listState: DeviceListState
  /** The scope as OPENED — seeds each list's widening warning across a remount. */
  readonly savedScope: RuleScopeDraft<number>
  /** The hub serves `devicesExclude` for this trigger (D641). */
  readonly exceptOffered: boolean
}

/** The Devices tab: the scope pre-selector over the one device list (D641). */
export function NotificationRuleDeviceScope({
  devices,
  scope,
  onChange,
  listState,
  savedScope,
  exceptOffered,
}: NotificationRuleDeviceScopeProps) {
  const names = new Map(devices.map((device) => [device.id, device.name]))
  const pickerItems = useMemo(() => devices.map(pickerDeviceOf), [devices])
  const items = useDeviceScopeItems(pickerItems)
  return (
    <RuleScopeSelector
      draft={scope}
      onChange={onChange}
      exceptOffered={exceptOffered}
      plural="devices"
      describe={(id) => names.get(id) ?? i18n.t('uiLibrary.devicePicker.deviceId', { id })}
      testId="rule-device-scope"
      pick={(mode) => ({
        kind: 'list',
        list: {
          items,
          listState,
          noun: 'device',
          emptyMeansAll: true,
          savedHadItems: (mode === 'only' ? savedScope.include : savedScope.exclude).length > 0,
        },
      })}
    />
  )
}
