import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A whole `location` status, as the cap pushes it.
interface Fix {
  latitude: number | null
  longitude: number | null
  accuracy: number | null
  heading: number | null
  speed: number | null
  fixAt: number | null
  lastChangedAt: number
}

const NOW = 1_700_000_000_000
let fix: Fix = {
  latitude: 45.46,
  longitude: 9.19,
  accuracy: 20,
  heading: null,
  speed: null,
  fixAt: NOW - 5 * 60_000,
  lastChangedAt: NOW,
}
let inside: readonly string[] = ['pl_office']
// `false`: the membership read has not answered (pending, refused for a non-admin, or failed).
let membershipAnswered = true

vi.mock('../../../generated/system-hooks', () => ({
  useLocationGetStatus: () => ({ data: fix, isPending: false }),
  usePlacesList: () => ({
    data: [
      {
        id: 'pl_office',
        name: 'Office',
        latitude: 45.4642,
        longitude: 9.19,
        radiusM: 200,
      },
      {
        id: 'pl_gym',
        name: 'Gym',
        latitude: 45.4701,
        longitude: 9.1822,
        radiusM: 120,
      },
    ],
    isPending: false,
  }),
  usePlacesGetMembership: () => ({
    data: membershipAnswered
      ? { placeIds: inside, lastFixAt: fix.fixAt, presence: 'Office' }
      : undefined,
    isPending: !membershipAnswered,
  }),
  usePlacesGetMapSettings: () => ({
    data: {
      tileUrl: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: 'x',
      geocoderUrl: null,
    },
    isPending: false,
  }),
}))

// Leaflet is not drawn in jsdom: a probe reports what the dialog hands the map.
vi.mock('../../geo-point-picker/GeoPointPicker', () => ({
  GeoPointPicker: (props: { value: { latitude: number } | null; readOnly?: boolean }) => (
    <div
      data-testid="geo-probe"
      data-readonly={String(props.readOnly === true)}
      data-has-value={String(props.value !== null)}
    />
  ),
}))

import { DeviceLocationDialog } from '../DeviceLocationDialog'

function open(): void {
  render(<DeviceLocationDialog open onClose={() => undefined} deviceId={7} deviceName="Car" />)
}

describe('DeviceLocationDialog', () => {
  beforeEach(() => {
    // jsdom does not implement <dialog>.showModal()/close(); stub them so the Dialog primitive runs.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    fix = {
      latitude: 45.46,
      longitude: 9.19,
      accuracy: 20,
      heading: null,
      speed: null,
      fixAt: NOW - 5 * 60_000,
      lastChangedAt: NOW,
    }
    inside = ['pl_office']
    membershipAnswered = true
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('shows the fix age and the names of the places the device is in, on a read-only map', async () => {
    open()
    expect(screen.getByText(/5m ago/)).toBeTruthy()
    expect(screen.getByText('Office')).toBeTruthy()
    expect(screen.queryByText('Gym')).toBeNull()
    const probe = await screen.findByTestId('geo-probe')
    expect(probe.getAttribute('data-readonly')).toBe('true')
    expect(probe.getAttribute('data-has-value')).toBe('true')
  })

  it('says the device is in no place when no membership matches', () => {
    inside = []
    open()
    expect(screen.getByText('In no place')).toBeTruthy()
  })

  it('says nothing about places while the membership read has not answered (D315)', () => {
    membershipAnswered = false
    open()
    expect(screen.getByText(/5m ago/)).toBeTruthy()
    expect(screen.queryByText('In no place')).toBeNull()
    expect(screen.queryByText('Office')).toBeNull()
  })

  it('latitude null: shows "No position yet" and draws no marker, never 0,0', () => {
    fix = {
      latitude: null,
      longitude: null,
      accuracy: null,
      heading: null,
      speed: null,
      fixAt: null,
      lastChangedAt: NOW,
    }
    open()
    expect(screen.getByText('No position yet')).toBeTruthy()
    expect(screen.queryByTestId('geo-probe')).toBeNull()
  })
})
