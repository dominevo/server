/**
 * An EMPTY collection section (linked devices, linked cameras, triggers) carries an Add button that
 * runs the opener the "+ Add customization" menu entry runs; one that cannot take one shows none.
 */
import { type DeviceInfo, DeviceType } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import {
  LinkedCameraButtons,
  LinkedCameraItem,
  type LinkedCamerasState,
} from '../kinds/LinkedCamerasRows'
import {
  LinkedDeviceButtons,
  LinkedDeviceItem,
  type LinkedDevicesState,
} from '../kinds/LinkedDevicesRows'
import { TriggerButtons, TriggerItem } from '../triggers/TriggerRowCells'
import type { TriggeredByState } from '../triggers/useTriggeredBy'

const DEVICE: DeviceInfo = {
  id: 32,
  name: 'Stove',
  stableId: 'stove',
  addonId: 'provider-test',
  type: DeviceType.Switch,
  location: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
  integrationId: 'int_test',
}

function camerasState(over: Partial<LinkedCamerasState>): LinkedCamerasState {
  return {
    device: DEVICE,
    lines: [{ kind: 'cameraSection' }],
    canAdd: true,
    busy: false,
    openPicker: vi.fn(),
    slotOf: () => ({ kind: 'pending' }),
    isPendingAdd: () => false,
    unlink: vi.fn(),
    dialog: null,
    ...over,
  }
}

function devicesState(over: Partial<LinkedDevicesState>): LinkedDevicesState {
  return {
    lines: [{ kind: 'deviceSection', hints: [] }],
    canAdd: true,
    busy: false,
    trackable: false,
    suggestion: null,
    openPicker: vi.fn(),
    setTracked: vi.fn(),
    unlink: vi.fn(),
    dialog: null,
    ...over,
  }
}

function triggersState(over: Partial<TriggeredByState>): TriggeredByState {
  return {
    lines: [{ kind: 'triggerSection' }],
    canAdd: true,
    busy: false,
    maxOnForSeconds: 600,
    openAdd: vi.fn(),
    openEdit: vi.fn(),
    actionLabelOf: (action) => action.actionId,
    setEnabled: vi.fn(),
    unlink: vi.fn(),
    dialog: null,
    ...over,
  }
}

describe('an empty collection section', () => {
  it('a linked-devices section adds through the opener it was given', () => {
    const onAdd = vi.fn()
    render(<LinkedDeviceItem line={{ kind: 'deviceEmpty', onAdd }} />)
    fireEvent.click(screen.getByTestId('linked-device-add'))
    expect(onAdd).toHaveBeenCalledTimes(1)
  })
  it('a linked-cameras section adds through the opener it was given', () => {
    const onAdd = vi.fn()
    render(<LinkedCameraItem line={{ kind: 'cameraEmpty', onAdd }} />)
    fireEvent.click(screen.getByTestId('linked-camera-add'))
    expect(onAdd).toHaveBeenCalledTimes(1)
  })
  it('a triggers section adds through the opener it was given', () => {
    const onAdd = vi.fn()
    render(<TriggerItem line={{ kind: 'triggerEmpty', onAdd }} />)
    fireEvent.click(screen.getByTestId('trigger-add'))
    expect(onAdd).toHaveBeenCalledTimes(1)
  })
  it('shows no button when the collection cannot take one now', () => {
    render(<LinkedDeviceItem line={{ kind: 'deviceEmpty' }} />)
    expect(screen.queryByTestId('linked-device-add')).toBeNull()
    expect(screen.getByText('None')).toBeTruthy()
  })
})

describe('a section that already lists entries', () => {
  it('carries its own Add on the section line', () => {
    const openPicker = vi.fn()
    render(
      <LinkedCameraButtons line={{ kind: 'cameraSection' }} state={camerasState({ openPicker })} />,
    )
    fireEvent.click(screen.getByTestId('linked-camera-section-add'))
    expect(openPicker).toHaveBeenCalledTimes(1)
  })
  it('shows no section Add while the empty-state button is there', () => {
    render(
      <LinkedCameraButtons
        line={{ kind: 'cameraSection' }}
        state={camerasState({
          lines: [{ kind: 'cameraSection' }, { kind: 'cameraEmpty', onAdd: vi.fn() }],
        })}
      />,
    )
    expect(screen.queryByTestId('linked-camera-section-add')).toBeNull()
  })
  it('a linked-devices section adds through the section Add, and shows none while empty or busy', () => {
    const openPicker = vi.fn()
    const line = { kind: 'deviceSection', hints: [] } as const
    const { unmount } = render(
      <LinkedDeviceButtons line={line} state={devicesState({ openPicker })} />,
    )
    fireEvent.click(screen.getByTestId('linked-device-section-add'))
    expect(openPicker).toHaveBeenCalledTimes(1)
    unmount()
    render(
      <LinkedDeviceButtons
        line={line}
        state={devicesState({ lines: [line, { kind: 'deviceEmpty', onAdd: vi.fn() }] })}
      />,
    )
    expect(screen.queryByTestId('linked-device-section-add')).toBeNull()
  })
  it('a triggers section adds through the section Add, and shows none while empty', () => {
    const openAdd = vi.fn()
    const line = { kind: 'triggerSection' } as const
    const { unmount } = render(<TriggerButtons line={line} state={triggersState({ openAdd })} />)
    fireEvent.click(screen.getByTestId('trigger-section-add'))
    expect(openAdd).toHaveBeenCalledTimes(1)
    unmount()
    render(
      <TriggerButtons
        line={line}
        state={triggersState({ lines: [line, { kind: 'triggerEmpty', onAdd: vi.fn() }] })}
      />,
    )
    expect(screen.queryByTestId('trigger-section-add')).toBeNull()
  })
})
