// @vitest-environment jsdom
/** The device card as a tile: what the hub shows this person of one device, and its main button. */
import type { DeviceDetail } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { garageDetail, lampDetail, lockDetail } from '../../dashboards/__fixtures__/details'
import { garage } from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { camera, lockLocked, offline } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, press, said, yes } from './command-screen'
import { change, commandError, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const later = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const detailReads = (): number => host.calls.filter((one) => one === 'deviceTiles.getDetail').length

const ID = 'card0001'

const detailed = (detail: DeviceDetail) => () => ({ unchanged: false, revision: 'r', detail })

function show(detail = lampDetail(1), tiles = [detail.tile]) {
  host.answers.set('deviceTiles.getDetail', detailed(detail))
  answers(() => ok())
  servePage(tiles, [widget(ID, 'device-card', [1], {})], { w: 4, h: 4 })
  open()
}

describe('the device card widget', () => {
  it('says the readings of the device under its name', async () => {
    show()

    await said('Energy today')
    await said('0.4 kWh')
    await said('Good signal')
    await said('Brightness')
    expect(screen.queryByText('Opens on the web page')).toBeNull()
  })

  it('is what a tile in the Complete style draws, whichever widget it is', async () => {
    host.answers.set('deviceTiles.getDetail', detailed(lampDetail(1)))
    answers(() => ok())
    const styled = { ...widget(ID, 'device-tile', [1], {}), look: { style: 'full' } }
    servePage([lampDetail(1).tile], [styled], { w: 4, h: 4 })
    open()

    await said('Energy today')
    await said('Brightness')
  })

  it('sends the main command from its button and opens the sheet from a row', async () => {
    show()
    await said('Energy today')

    await press('Turn off: Lamp')
    await waitFor(() => expect(host.attempts).toHaveLength(1))

    await press('Good signal')
    await screen.findByRole('dialog', { name: 'Lamp' })
    expect(await dialog()).toBeTruthy()
  })

  it('says of one out of reach that what it shows is from before, and offers no command', async () => {
    const detail = { ...lampDetail(1), tile: offline(1, 'Lamp') }
    show(detail)

    await said('Not reachable: what you see is what it last said')
    await said('Energy today')
    expect(screen.queryByRole('button', { name: /^Turn / })).toBeNull()
  })

  it('never names a device this person may not see', async () => {
    servePage([], [widget(ID, 'device-card', [1], { title: 'Vault' })], { w: 4, h: 4 })
    open()

    await said('Not available')
    expect(screen.queryByText('Vault')).toBeNull()
    expect(host.calls).not.toContain('deviceTiles.getDetail')
  })

  it('says a refused read is not read, and reads again at a press', async () => {
    let refused = true
    const detail = lampDetail(1)
    servePage([detail.tile], [widget(ID, 'device-card', [1], {})], { w: 4, h: 4 })
    host.answers.set('deviceTiles.getDetail', () => {
      if (refused) throw new Error('no answer')
      return { unchanged: false, revision: 'r', detail }
    })
    open()

    await said('Could not be read')
    expect(screen.queryByText('Energy today')).toBeNull()
    refused = false
    await press('Lamp, Could not be read')
    await said('Energy today')
    expect(await button('Energy today')).toBeTruthy()
  })

  it('shows the picture of a camera above what it says', async () => {
    show({ ...lampDetail(1), tile: camera(1, 'Lamp') })

    await said('Energy today')
    expect(screen.getByTestId('picture')).toBeTruthy()
  })
})

describe('the readings of a device card', () => {
  async function showOnTimers(): Promise<void> {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    show()
    await said('Energy today')
  }

  it('are read again at an interval, and when the device changes', async () => {
    await showOnTimers()
    const first = detailReads()

    await later(31_000)
    expect(detailReads()).toBeGreaterThan(first)

    const second = detailReads()
    act(() => fireDeviceChange(1))
    await later(3_000)
    expect(detailReads()).toBeGreaterThan(second)
  })

  it('are not read while nobody looks', async () => {
    await showOnTimers()
    act(() => change({ frameActive: false }))
    const before = detailReads()

    await later(95_000)

    expect(detailReads()).toBe(before)
  })

  it('are said to be old when they cannot be read again', async () => {
    await showOnTimers()
    expect(screen.queryByText(/These readings are old/)).toBeNull()
    host.answers.set('deviceTiles.getDetail', () => {
      throw new Error('no answer')
    })

    await later(31_000)

    await said('These readings are old: they could not be read again.')
    expect(screen.getByText('Energy today')).toBeTruthy()
  })
})

describe('a command of a device card', () => {
  const cancel = async (): Promise<void> => {
    const asked = await screen.findByRole('dialog')
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
  }

  it('asks before a lock, and sends nothing when called off', async () => {
    show(lockDetail(1), [lockLocked(1)])

    await press('Unlock: Front door')
    await cancel()

    expect(dialog()).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })

  it('asks before a garage, and sends nothing when called off', async () => {
    show(garageDetail(1), [garage(1)])

    await press('Open: Garage door')
    await cancel()

    expect(dialog()).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })

  it('says beside the state that it did not run, and keeps its button', async () => {
    show(lockDetail(1), [lockLocked(1)])
    answers(() => {
      throw commandError('refused')
    })

    await press('Unlock: Front door')
    await yes('Unlock')

    await said('Not run')
    await button('Unlock: Front door')
    expect((await button('Locked')).getAttribute('aria-label')).toContain('Not run')
  })

  it('says beside the state that nobody knows, and takes no second press', async () => {
    show(lockDetail(1), [lockLocked(1)])
    answers(() => {
      throw commandError('unknown')
    })

    await press('Unlock: Front door')
    await yes('Unlock')

    await screen.findAllByText('No answer: it may have run')
    await button('Locked')
    expect(screen.queryByRole('button', { name: /^Unlock: / })).toBeNull()
  })
})
