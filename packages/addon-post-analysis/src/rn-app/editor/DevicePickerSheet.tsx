/**
 * DevicePickerSheet — the device picker the rule editor opens (`ItemPicker.tsx`). On a viewer that
 * carries the kit `Selector` (host API 14) it is the viewer's ONE selector, with Select all and a
 * windowed list; on an older viewer the app keeps its own grouped sheet. The choice is made by the
 * presence of the export, never by a version number (`kit-extras.ts`).
 */
import React from 'react'

import { KitSelector } from '../kit-extras.js'
import type { PickerId } from '../form/device-picker-model.js'
import { LegacyDevicePickerSheet, type DevicePickerSheetProps } from './LegacyDevicePickerSheet.js'
import { SelectorDevicePickerSheet } from './SelectorDevicePickerSheet.js'

export type { DevicePickerSheetProps } from './LegacyDevicePickerSheet.js'

export function DevicePickerSheet<Id extends PickerId = number>(
  props: DevicePickerSheetProps<Id>,
): React.JSX.Element {
  return KitSelector !== undefined ? (
    <SelectorDevicePickerSheet<Id> {...props} selector={KitSelector} />
  ) : (
    <LegacyDevicePickerSheet<Id> {...props} />
  )
}
