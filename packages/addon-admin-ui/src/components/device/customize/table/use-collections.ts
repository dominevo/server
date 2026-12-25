/**
 * The state of every collection section a device gets. The hooks are called in a fixed order
 * for every device (rules of hooks); a section the device does not get is called with
 * `enabled` false, so it reads nothing, and its state is null.
 */
import type { DeviceInfo } from '@dominevo/types'
import { EXTENSION_SLOT_ROWS } from '../kinds/ExtensionSlotSections'
import { type LinkedActionsState, useLinkedActions } from '../kinds/LinkedActionsCard'
import { type LinkedCamerasState, useLinkedCameras } from '../kinds/LinkedCamerasRows'
import type { LinkedDevicesState } from '../kinds/LinkedDevicesRows'
import { type ProvidersState, useProviders } from '../kinds/ProviderRows'
import { useUsedBy, type UsedByState } from '../kinds/UsedByRows'
import type { LinkSideState } from '../triggers/link-lines'
import { useDeviceLinks } from '../triggers/useDeviceLinks'
import { type CollectionId, collectionOf } from './collection-sections'

export interface CollectionStates {
  readonly actions: LinkedActionsState | null
  readonly devices: LinkedDevicesState | null
  readonly cameras: LinkedCamerasState | null
  readonly triggers: LinkSideState
  readonly controls: LinkSideState
  readonly providers: ProvidersState
  readonly usedBy: UsedByState
}

export function useCollections(device: DeviceInfo): CollectionStates {
  const gets = {
    actions: collectionOf('actions').appliesTo(device),
    devices: collectionOf('devices').appliesTo(device),
    cameras: collectionOf('cameras').appliesTo(device),
  }
  const actions = useLinkedActions(device, gets.actions)
  const devices = EXTENSION_SLOT_ROWS['linked-devices'].useRows(device, gets.devices)
  const cameras = useLinkedCameras(device, gets.cameras)
  const links = useDeviceLinks(device)
  const providers = useProviders(device)
  const usedBy = useUsedBy(device)
  return {
    actions: gets.actions ? actions : null,
    devices: gets.devices ? devices : null,
    cameras: gets.cameras ? cameras : null,
    triggers: links.triggeredBy,
    controls: links.controls,
    providers,
    usedBy,
  }
}

/** Linked actions can add while the list is read and an action is left to link. */
export function actionsAddOf(state: LinkedActionsState): SectionAdd | null {
  return state.ready && state.available.length > 0
    ? { open: state.openPicker, disabled: state.saving }
    : null
}

/** What a section's header Add does: null when the section cannot take an entry now. */
export interface SectionAdd {
  readonly open: () => void
  readonly disabled: boolean
}

export function sectionAddOf(id: CollectionId, states: CollectionStates): SectionAdd | null {
  switch (id) {
    case 'actions':
      return states.actions === null ? null : actionsAddOf(states.actions)
    case 'devices':
      return states.devices !== null && states.devices.canAdd
        ? { open: states.devices.openPicker, disabled: false }
        : null
    case 'cameras':
      return states.cameras !== null && states.cameras.canAdd && !states.cameras.busy
        ? { open: states.cameras.openPicker, disabled: false }
        : null
    case 'triggers':
      return states.triggers.canAdd && !states.triggers.busy
        ? { open: states.triggers.openAdd, disabled: false }
        : null
    case 'controls':
      return states.controls.canAdd && !states.controls.busy
        ? { open: states.controls.openAdd, disabled: false }
        : null
    case 'providers':
    case 'usedBy':
      return null
  }
}
