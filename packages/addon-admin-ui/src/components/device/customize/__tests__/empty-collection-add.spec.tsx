/**
 * An EMPTY collection section (linked devices, linked cameras, triggers) carries an Add button that
 * runs the opener the "+ Add customization" menu entry runs; one that cannot take one shows none.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { LinkedCameraItem } from '../kinds/LinkedCamerasRows'
import { LinkedDeviceItem } from '../kinds/LinkedDevicesRows'
import { TriggerItem } from '../triggers/TriggerRowCells'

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
