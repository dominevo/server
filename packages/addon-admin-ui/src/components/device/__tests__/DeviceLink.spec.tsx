/**
 * A device named in a Customize row is one click from its page: the shared
 * `DeviceLink` paints the name as a router link, and as plain text while no
 * device id is known.
 */
import { devicePath } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { SourceOfName } from '../customize/table/SourceOfName'
import { DeviceLink } from '../DeviceLink'

describe('DeviceLink', () => {
  it('links the name to the device page', () => {
    render(
      <MemoryRouter>
        <DeviceLink deviceId={42}>Porch</DeviceLink>
      </MemoryRouter>,
    )
    const link = screen.getByTestId('device-link-42')
    expect(link.getAttribute('href')).toBe(devicePath(42))
    expect(link.textContent).toBe('Porch')
  })

  it('is plain text when no device is known', () => {
    render(
      <MemoryRouter>
        <DeviceLink deviceId={null}>Porch</DeviceLink>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('Porch')).toBeTruthy()
  })
})

describe('SourceOfName', () => {
  it('links only the device, the field stays text', () => {
    render(
      <MemoryRouter>
        <span data-testid="cell">
          <SourceOfName deviceId={7} name="Plug" field="Level" />
        </span>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('device-link-7').textContent).toBe('Plug')
    expect(screen.getByTestId('cell').textContent).toBe('Plug · Level')
  })
})
