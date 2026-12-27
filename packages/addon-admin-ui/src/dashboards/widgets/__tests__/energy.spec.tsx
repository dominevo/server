/** The energy of the house, for a person who is not an administrator. */
import type { EnergySystemStatus } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { ENERGY_STATUS } from '../../__fixtures__/readings'
import { tile } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ energy: vi.fn() }))
const person = personClient({ 'energySystem.getStatus': hub.energy })
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const openDevice = vi.fn()
const nothing = (): void => undefined

function draw() {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile: tile(101, { name: 'Energy', icon: 'zap' }) }),
    stale: false,
    connected: true,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <PageTilesContext.Provider value={page}>
          <WidgetTapsContext.Provider
            value={{ pageTitle: () => undefined, openPage: nothing, openDevice }}
          >
            <WidgetCell widget={widget('energy01', 'energy', [101])} size={{ w: 4, h: 2 }} />
          </WidgetTapsContext.Provider>
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const parts = () => screen.getAllByRole('listitem').map(({ textContent }) => textContent)
const answer = (over: Partial<EnergySystemStatus>): void => {
  hub.energy.mockResolvedValue({ ...ENERGY_STATUS, ...over })
}

beforeEach(() => {
  hub.energy.mockReset().mockResolvedValue(ENERGY_STATUS)
  openDevice.mockReset()
})
afterEach(() => {
  cleanup()
  expect(person.refused).toEqual([])
})

describe('the energy', () => {
  it('draws the parts the system has, which way each goes, and what was produced', async () => {
    draw()
    expect(await screen.findByText('18.4 kWh produced today')).toBeTruthy()
    expect(parts()).toEqual([
      '4.2 kWSolar',
      '0.9 kWGrid, Export',
      '1.1 kWHome',
      '78%Storage, Charging',
    ])
    fireEvent.click(screen.getByRole('button', { name: /Energy/ }))
    expect(openDevice).toHaveBeenCalledWith(101)
  })

  it('keeps a part whose power nobody knows, with a dash and never 0', async () => {
    answer({ grid: { ...grid(), powerW: null }, storage: null })
    draw()
    expect(await screen.findByText('Grid')).toBeTruthy()
    expect(parts()).toContain('—Grid')
    expect(screen.queryByText(/^0/)).toBeNull()
  })

  it('says what came from the grid where nothing is produced, and nothing it does not know', async () => {
    answer({ solar: null })
    draw()
    expect(await screen.findByText('1.2 kWh from the grid today')).toBeTruthy()
    expect(screen.queryByText('Solar')).toBeNull()
    cleanup()
    answer({ solar: null, grid: null })
    draw()
    expect(await screen.findByText('Home')).toBeTruthy()
    expect(screen.queryByText(/kWh/)).toBeNull()
  })

  it('tells nothing reported, refused and failed apart', async () => {
    hub.energy.mockResolvedValue(null)
    draw()
    expect(await screen.findByText('State unknown')).toBeTruthy()
    cleanup()
    hub.energy.mockRejectedValue(forbidden())
    draw()
    expect(await screen.findByText('Not available')).toBeTruthy()
    cleanup()
    hub.energy.mockRejectedValue(new Error('no answer'))
    draw()
    const again = await screen.findByRole('button', { name: 'Not read, try again' })
    hub.energy.mockResolvedValue(ENERGY_STATUS)
    fireEvent.click(again)
    expect(await screen.findByText('18.4 kWh produced today')).toBeTruthy()
  })
})

function grid(): NonNullable<EnergySystemStatus['grid']> {
  if (ENERGY_STATUS.grid === null) throw new Error('the fixture has a grid')
  return ENERGY_STATUS.grid
}
