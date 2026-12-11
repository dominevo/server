/**
 * Every collection section (linked devices, linked cameras, triggers) carries ONE Add, the
 * `SectionAddButton` on its header line, empty or not; the empty body is only "None".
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
  it('shows only "None" in the body, never a button', () => {
    const { unmount } = render(<LinkedDeviceItem line={{ kind: 'deviceEmpty' }} />)
    expect(screen.getByText('None')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    unmount()
    const cameras = render(<LinkedCameraItem line={{ kind: 'cameraEmpty' }} />)
    expect(screen.getByText('None')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    cameras.unmount()
    render(<TriggerItem line={{ kind: 'triggerEmpty' }} />)
    expect(screen.getByText('None')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('the section header Add, empty or not', () => {
  it('a linked-cameras section adds through the section Add, also while empty', () => {
    const openPicker = vi.fn()
    const line = { kind: 'cameraSection' } as const
    const { unmount } = render(
      <LinkedCameraButtons line={line} state={camerasState({ openPicker })} />,
    )
    fireEvent.click(screen.getByTestId('linked-camera-section-add'))
    expect(openPicker).toHaveBeenCalledTimes(1)
    unmount()
    render(
      <LinkedCameraButtons
        line={line}
        state={camerasState({ lines: [line, { kind: 'cameraEmpty' }] })}
      />,
    )
    expect(screen.getByTestId('linked-camera-section-add')).toBeTruthy()
  })
  it('a linked-devices section adds through the section Add, also while empty', () => {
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
        state={devicesState({ lines: [line, { kind: 'deviceEmpty' }] })}
      />,
    )
    expect(screen.getByTestId('linked-device-section-add')).toBeTruthy()
  })
  it('a triggers section adds through the section Add, also while empty', () => {
    const openAdd = vi.fn()
    const line = { kind: 'triggerSection' } as const
    const { unmount } = render(<TriggerButtons line={line} state={triggersState({ openAdd })} />)
    fireEvent.click(screen.getByTestId('trigger-section-add'))
    expect(openAdd).toHaveBeenCalledTimes(1)
    unmount()
    render(
      <TriggerButtons
        line={line}
        state={triggersState({ lines: [line, { kind: 'triggerEmpty' }] })}
      />,
    )
    expect(screen.getByTestId('trigger-section-add')).toBeTruthy()
  })
  it('shows none when the collection cannot take one now', () => {
    render(
      <TriggerButtons line={{ kind: 'triggerSection' }} state={triggersState({ canAdd: false })} />,
    )
    expect(screen.queryByTestId('trigger-section-add')).toBeNull()
  })
})
