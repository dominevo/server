// @vitest-environment jsdom
/** An energy system as a tile: its parts, and never a part nobody measured as nothing flowing. */
import type { DeviceTile, EnergySystemStatus } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, offline } from '../../dashboards/__fixtures__/tiles'
import { button, open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const WIDE = { w: 4, h: 2 }
const SMALL = { w: 2, h: 1 }

const system = (over: Partial<EnergySystemStatus> = {}): EnergySystemStatus => ({
  solar: { powerW: 1400, energyKwh: null, todayKwh: 18.4 },
  grid: { powerW: -500, importKwh: null, exportKwh: null, importTodayKwh: 2, exportTodayKwh: 1 },
  house: { powerW: 900, energyKwh: null, todayKwh: 6.2 },
  heatPump: null,
  storage: {
    stateOfChargePct: 76,
    storedKwh: null,
    capacityKwh: null,
    powerW: 300,
    chargedKwh: null,
    dischargedKwh: null,
    chargedTodayKwh: null,
    dischargedTodayKwh: null,
    healthPct: null,
  },
  lastFetchedAt: 1,
  ...over,
})

function show(cells = WIDE, tile: DeviceTile = lampOff(4, 'Plant'), title?: string): void {
  servePage(
    [tile],
    [widget('energy001', 'energy', [tile.authority], title ? { title } : {})],
    cells,
  )
  open()
}

const label = async (name: string): Promise<string> =>
  (await button(name)).getAttribute('aria-label') ?? ''

describe('the energy widget', () => {
  it('draws each part the system has with what goes through it, and what the day gave', async () => {
    host.answers.set('energySystem.getStatus', () => system())
    show()

    await waitFor(async () =>
      expect(await label('Plant')).toBe(
        'Plant, Today 18.4 kWh produced, Sun 1.4 kW, House 0.9 kW, Battery, Charging 76%, Grid, To the grid 0.5 kW',
      ),
    )
    expect(screen.getAllByTestId('energy-part')).toHaveLength(4)
    expect(screen.queryByText('Opens on the web page')).toBeNull()
  })

  it('draws no circle for a part the system does not have', async () => {
    host.answers.set('energySystem.getStatus', () => system({ storage: null, solar: null }))
    show()

    await waitFor(() => expect(screen.getAllByTestId('energy-part')).toHaveLength(2))
    expect(await label('Plant')).toContain('Today 2 kWh from the grid')
    expect(await label('Plant')).not.toContain('Sun')
  })

  it('writes a dash for a part nobody measured, never zero', async () => {
    const house = { powerW: null, energyKwh: null, todayKwh: null }
    host.answers.set('energySystem.getStatus', () => system({ house }))
    show()

    await waitFor(async () => expect(await label('Plant')).toContain('House —'))
    expect(screen.queryByText('0 kW')).toBeNull()
  })

  it('says a system that reported nothing is not known', async () => {
    host.answers.set('energySystem.getStatus', () => null)
    show()

    await waitFor(async () => expect(await label('Plant')).toContain('Unknown'))
    expect(screen.queryAllByTestId('energy-part')).toHaveLength(0)
  })

  it('says a read that failed was not read, and reads again at a press', async () => {
    let fails = true
    host.answers.set('energySystem.getStatus', () => {
      if (fails) throw new Error('no answer')
      return system()
    })
    show()

    await waitFor(async () => expect(await label('Plant')).toContain('Could not be read'), {
      timeout: 5_000,
    })
    expect(screen.queryAllByTestId('energy-part')).toHaveLength(0)
    fails = false
    fireEvent.click(await button('Plant'))
    await waitFor(() => expect(screen.getAllByTestId('energy-part')).toHaveLength(4), {
      timeout: 3_000,
    })
  })

  it.each([
    ['four cells', WIDE],
    ['two cells', SMALL],
  ])('says in %s that a refused read is not available, never that nothing flows', async (_, cells) => {
    host.answers.set('energySystem.getStatus', () => {
      throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
    })
    show(cells)

    await waitFor(async () => expect(await label('Plant')).toContain('Not available'), {
      timeout: 5_000,
    })
    expect(screen.queryAllByTestId('energy-part')).toHaveLength(0)
    expect(screen.queryByText(/^0 k?W$/)).toBeNull()
  })

  it('reads a small tile again at a press after a read that failed', async () => {
    let fails = true
    host.answers.set('energySystem.getStatus', () => {
      if (fails) throw new Error('no answer')
      return system({ house: { powerW: 412, energyKwh: null, todayKwh: 6.2 } })
    })
    show(SMALL)

    await waitFor(async () => expect(await label('Plant')).toContain('Could not be read'), {
      timeout: 5_000,
    })
    fails = false
    fireEvent.click(await button('Plant'))
    await waitFor(async () => expect(await label('Consumption')).toContain('412 W'), {
      timeout: 3_000,
    })
  })

  it('says a system that is away is so, and asks nothing of it', async () => {
    host.answers.set('energySystem.getStatus', () => system())
    show(WIDE, offline(4, 'Plant'))

    await waitFor(async () => expect(await label('Plant')).toContain('Not reachable'))
    expect(host.calls).not.toContain('energySystem.getStatus')
  })

  it('says in two cells what the house takes now, and today', async () => {
    host.answers.set('energySystem.getStatus', () =>
      system({ house: { powerW: 412, energyKwh: null, todayKwh: 6.2 } }),
    )
    show(SMALL)

    await waitFor(async () =>
      expect(await label('Consumption')).toBe('Consumption, 412 W, Today 6.2 kWh'),
    )
  })

  it('says in two cells that what the house takes is not known, never zero', async () => {
    host.answers.set('energySystem.getStatus', () =>
      system({ house: { powerW: null, energyKwh: null, todayKwh: null } }),
    )
    show(SMALL)

    await waitFor(async () => expect(await label('Consumption')).toContain('Unknown'))
    expect(screen.queryByText('0 W')).toBeNull()
  })

  it('opens the sheet of its device', async () => {
    host.answers.set('energySystem.getStatus', () => system())
    show()

    await waitFor(() => expect(screen.getAllByTestId('energy-part')).toHaveLength(4))
    fireEvent.click(await button('Plant'))
    await screen.findByRole('dialog', { name: 'Plant' }, { timeout: 3_000 })
  })
})
