import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_LABELS, buildModel, WASHER_SLICES } from './fixtures'

// `null` is a model the hub does not serve: the host's fallback card is drawn.
let modelServed = true
let boundCaps: readonly string[] = ['running-state', 'power-meter']

vi.mock('../../../generated/system-hooks', () => ({
  useHeroLayoutGetHeroModel: () => ({
    status: 'success',
    data: modelServed
      ? buildModel('washer', ['running-state', 'power-meter'], WASHER_SLICES)
      : null,
    refetch: async () => undefined,
  }),
  useDeviceManagerGetBindings: () => ({
    status: 'success',
    data: { entries: boundCaps.map((capName) => ({ capName })) },
  }),
}))
vi.mock('../card-display-subject', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../card-display-subject')>()),
  CardDisplaySubjectProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../use-hero-live-refresh', () => ({
  useHeroLiveRefresh: () => undefined,
}))
vi.mock('../../../contexts/system-context', () => ({
  useTrpcClient: () => ({}),
}))
vi.mock('../../confirm-dialog', () => ({
  useConfirm: () => async () => true,
  useAlertIfAvailable: () => undefined,
}))
vi.mock('../../device-location-dialog/DeviceLocationDialog', () => ({
  DeviceLocationDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="location-dialog" /> : null,
}))

import { ModelHero } from '../ModelHero'

function draw(): void {
  render(
    <ModelHero deviceId={7} canActuate lang="en" labels={TEST_LABELS} fallback={<p>fallback</p>} />,
  )
}

describe('ModelHero location button', () => {
  beforeEach(() => {
    modelServed = true
  })
  afterEach(cleanup)

  it('is absent when the device has no location binding', () => {
    boundCaps = ['running-state', 'power-meter']
    draw()
    expect(screen.queryByTestId('hero-location-button')).toBeNull()
  })

  it('is in the top row when the device has a location binding', () => {
    boundCaps = ['running-state', 'power-meter', 'location']
    draw()
    const button = screen.getByTestId('hero-location-button')
    expect(screen.getByTestId('hero-card-top').contains(button)).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('Location')
  })

  it('opens the location dialog when the button is pressed', () => {
    boundCaps = ['running-state', 'power-meter', 'location']
    draw()
    expect(screen.queryByTestId('location-dialog')).toBeNull()
    fireEvent.click(screen.getByTestId('hero-location-button'))
    expect(screen.getByTestId('location-dialog')).toBeTruthy()
  })

  it('fallback card: the button is present with a location binding', () => {
    modelServed = false
    boundCaps = ['location']
    draw()
    expect(screen.getByText('fallback')).toBeTruthy()
    expect(screen.getByTestId('hero-location-button')).toBeTruthy()
  })

  it('fallback card: no button without a location binding', () => {
    modelServed = false
    boundCaps = ['switch']
    draw()
    expect(screen.getByText('fallback')).toBeTruthy()
    expect(screen.queryByTestId('hero-location-button')).toBeNull()
  })
})
