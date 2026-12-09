/**
 * An EMPTY collection section (linked devices, linked cameras, triggers) carries an Add button that
 * runs the opener the "+ Add customization" menu entry runs; one that cannot take one shows none.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import {
  LinkedCameraButtons,
  LinkedCameraItem,
  type LinkedCamerasState,
} from '../kinds/LinkedCamerasRows'
import { LinkedDeviceItem } from '../kinds/LinkedDevicesRows'
import { TriggerItem } from '../triggers/TriggerRowCells'

function camerasState(over: Partial<LinkedCamerasState>): LinkedCamerasState {
  const base = {
    lines: [{ kind: 'cameraSection' }],
    canAdd: true,
    busy: false,
    openPicker: vi.fn(),
  }
  // The section button reads only these four fields.
  return Object.assign(base, over) as LinkedCamerasState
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
})
