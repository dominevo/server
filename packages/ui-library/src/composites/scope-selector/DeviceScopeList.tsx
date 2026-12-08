/**
 * A device list on the selection shell with no "All | Only these" row: the
 * field that simply says which devices (a rule's camera list, a viewer's
 * allowed devices). The devices are grouped by area and typed, like the
 * device scope; the caller hands over the COMPATIBLE devices only (D1138).
 */
import type { ReactNode } from 'react'
import type { PickerItem } from '../device-picker/device-picker-model'
import { ScopeList, type ScopeListProps } from './ScopeSelector'
import { useDeviceScopeItems } from './use-scope-items'

export interface DeviceScopeListProps extends Omit<ScopeListProps<number>, 'items' | 'noun'> {
  readonly devices: readonly PickerItem<number>[]
  readonly noun?: ScopeListProps<number>['noun']
}

export function DeviceScopeList({
  devices,
  noun = 'camera',
  ...rest
}: DeviceScopeListProps): ReactNode {
  const items = useDeviceScopeItems(devices)
  return <ScopeList items={items} noun={noun} {...rest} />
}
