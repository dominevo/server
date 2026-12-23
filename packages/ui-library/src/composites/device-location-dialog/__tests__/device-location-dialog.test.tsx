import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
let ownerUserId: string | undefined = undefined
// `false`: the user list is refused (a non-admin) or has not answered.
let usersAnswered = true
// `false`: the device read has not answered.
let deviceAnswered = true
// `personal-device` asks for the stays; any other type asks for nothing.
let deviceType = 'camera'
const STAY = {
  startMs: NOW - 3_600_000,
  endMs: null,
  lat: 45.5,
  lon: 9.2,
  fixCount: 4,
  placeIds: [],
  addressState: 'found',
  address: { displayName: 'Via Roma 1, Milano' },
  startsBeforeWindow: false,
  endsAfterWindow: false,
}
let staysEnabled: boolean | undefined
// The window the stays were last asked for.
let staysAsked: { sinceMs: number; untilMs: number } | null = null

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
  useMapProviderGetMapConfig: () => ({
    data: {
      tileUrlTemplate: '/addon/map-provider/tiles/{z}/{x}/{y}',
      attribution: 'x',
      maxZoom: 19,
      tileSizePx: 256,
    },
    isPending: false,
  }),
  useDeviceManagerGetDevice: () => ({
    data: deviceAnswered
      ? {
          id: 7,
          name: 'Car',
          type: deviceType,
          ...(ownerUserId === undefined ? {} : { ownerUserId }),
        }
      : undefined,
  }),
  usePersonalDeviceAppListStays: (
    input: { sinceMs: number; untilMs: number },
    opts?: { enabled?: boolean },
  ) => {
    staysEnabled = opts?.enabled
    staysAsked = { sinceMs: input.sinceMs, untilMs: input.untilMs }
    return {
      data: { stays: [STAY], truncated: false },
      isPending: false,
      isError: false,
    }
  },
  useUserManagementListUsers: () => ({
    data: usersAnswered
      ? [
          { id: 'u1', username: 'gianluca', displayName: null },
          { id: 'u2', username: 'anna', displayName: 'Anna R.' },
        ]
      : undefined,
  }),
}))

// The address line is probed too: what matters here is WHICH position it is asked about.
vi.mock('../../geo-point-picker/GeoAddress', () => ({
  GeoAddress: (props: { deviceId?: number; latitude: number | null; longitude: number | null }) => (
    <div
      data-testid="address-probe"
      data-device={String(props.deviceId)}
      data-at={`${String(props.latitude)},${String(props.longitude)}`}
    />
  ),
}))

// Leaflet is not drawn in jsdom: a probe reports what the dialog hands the map.
vi.mock('../../geo-point-picker/GeoPointPicker', () => ({
  GeoPointPicker: (props: {
    value: { latitude: number } | null
    readOnly?: boolean
    locate?: boolean
    markers?: readonly { id: string; selected?: boolean }[]
    focusMarkerId?: string | null
  }) => (
    <div
      data-testid="geo-probe"
      data-locate={String(props.locate === true)}
      data-readonly={String(props.readOnly === true)}
      data-has-value={String(props.value !== null)}
      data-markers={(props.markers ?? [])
        .map((m) => `${m.id}${m.selected === true ? '*' : ''}`)
        .join('|')}
      data-focus={String(props.focusMarkerId ?? '')}
    />
  ),
}))

import { DeviceLocationDialog } from '../DeviceLocationDialog'

function open(deviceName: string | null = 'Car'): void {
  render(
    <DeviceLocationDialog
      open
      onClose={() => undefined}
      deviceId={7}
      {...(deviceName === null ? {} : { deviceName })}
    />,
  )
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
    ownerUserId = undefined
    usersAnswered = true
    deviceAnswered = true
    deviceType = 'camera'
    staysEnabled = undefined
    staysAsked = null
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
    expect(screen.queryByTestId('address-probe')).toBeNull()
  })

  it('asks the address of the DEVICE fix, naming the device', () => {
    open()
    const probe = screen.getByTestId('address-probe')
    expect(probe.getAttribute('data-at')).toBe('45.46,9.19')
    expect(probe.getAttribute('data-device')).toBe('7')
  })

  it('never offers the browser position on a device map', async () => {
    const getCurrentPosition = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition },
      configurable: true,
    })
    try {
      open()
      const probe = await screen.findByTestId('geo-probe')
      expect(probe.getAttribute('data-locate')).toBe('false')
      expect(screen.queryByRole('button', { name: 'Use current position' })).toBeNull()
      expect(getCurrentPosition).not.toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(navigator, 'geolocation')
    }
  })

  it('names the owning account beside the device in the title', () => {
    ownerUserId = 'u2'
    open('iPhone')
    expect(screen.getByText('Location of iPhone (Anna R.)')).toBeTruthy()
  })

  it('names only the device when it has no owner, or the owner is not known', () => {
    open('iPhone')
    expect(screen.getByText('Location of iPhone')).toBeTruthy()
    cleanup()
    ownerUserId = 'u2'
    usersAnswered = false
    open('iPhone')
    expect(screen.getByText('Location of iPhone')).toBeTruthy()
  })

  it('names the device it read when the caller passes no name', () => {
    ownerUserId = 'u2'
    open(null)
    expect(screen.getByText('Location of Car (Anna R.)')).toBeTruthy()
  })

  it('reads "Location" while the device is not known, never a dangling "Location of"', () => {
    deviceAnswered = false
    open(null)
    expect(screen.getByText('Location')).toBeTruthy()
    expect(screen.queryByText(/Location of/)).toBeNull()
  })

  it('a personal device lists its stays and keeps the current-position pin; a row click selects the stay on the map', async () => {
    deviceType = 'personal-device'
    open()
    expect(staysEnabled).toBe(true)
    expect(screen.getByText('Via Roma 1, Milano')).toBeTruthy()
    const probe = await screen.findByTestId('geo-probe')
    expect(probe.getAttribute('data-has-value')).toBe('true')
    expect(probe.getAttribute('data-markers')).toBe('pl_office')
    fireEvent.click(screen.getByText('Via Roma 1, Milano'))
    const after = await screen.findByTestId('geo-probe')
    expect(after.getAttribute('data-markers')).toBe(`pl_office|stay:${String(STAY.startMs)}*`)
    expect(after.getAttribute('data-focus')).toBe(`stay:${String(STAY.startMs)}`)
  })

  it('any other device asks for no stays and shows no table', () => {
    open()
    expect(staysEnabled).toBe(false)
    expect(screen.queryByTestId('device-stays')).toBeNull()
  })

  it('a reopened dialog asks for the 24 h that end NOW, not the window it was first mounted with', () => {
    deviceType = 'personal-device'
    const element = (isOpen: boolean) => (
      <DeviceLocationDialog open={isOpen} onClose={() => undefined} deviceId={7} deviceName="Car" />
    )
    const view = render(element(false))
    // Mounted closed, long before it is opened.
    vi.setSystemTime(NOW + 3 * 3_600_000)
    view.rerender(element(true))
    expect(staysAsked?.untilMs).toBe(NOW + 3 * 3_600_000)
    expect(staysAsked?.sinceMs).toBe(NOW + 3 * 3_600_000 - 24 * 3_600_000)
    view.rerender(element(false))
    vi.setSystemTime(NOW + 5 * 3_600_000)
    view.rerender(element(true))
    expect(staysAsked?.untilMs).toBe(NOW + 5 * 3_600_000)
  })
})
