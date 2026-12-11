/**
 * The body of an EMPTY collection section (linked devices, linked cameras, triggers) is only
 * "None": the one Add lives on the section header line (`collection-sections.spec.tsx`).
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import '../../../../i18n'
import { LinkedCameraItem } from '../kinds/LinkedCamerasRows'
import { LinkedDeviceItem } from '../kinds/LinkedDevicesRows'
import { TriggerItem } from '../triggers/TriggerRowCells'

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
