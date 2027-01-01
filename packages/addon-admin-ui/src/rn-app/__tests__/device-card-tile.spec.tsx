// @vitest-environment jsdom
/** The device card as a tile: what the hub shows this person of one device, and its main button. */
import type { DeviceDetail } from '@dominevo/types'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { widget } from '../../dashboards/__fixtures__/documents'
import { camera, offline } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, press, said } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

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
