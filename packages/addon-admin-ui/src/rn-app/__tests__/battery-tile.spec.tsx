// @vitest-environment jsdom
/** The battery of a device as a tile: how full it is, and never a zero nobody measured. */
import type { DeviceTile } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, offline } from '../../dashboards/__fixtures__/tiles'
import { button, open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const levels = (values: readonly (number | null)[]) => (input: unknown) => {
  const items: readonly unknown[] = Reflect.get(Object(input), 'items')
  return {
    items: items.map((_one, i) => ({ value: values[i] ?? null, quantity: null, display: null })),
  }
}

function show(tile: DeviceTile = lampOff(4, 'Remote'), title?: string): void {
  servePage([tile], [widget('battery01', 'battery', [tile.authority], title ? { title } : {})])
  open()
}

const label = async (name: string): Promise<string> =>
  (await button(name)).getAttribute('aria-label') ?? ''

describe('the battery widget', () => {
  it('says how full the battery of its device is, under the name of the device', async () => {
    host.answers.set('deviceTiles.readValues', levels([82]))
    show()

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 82%'))
    expect(screen.queryByText('Opens on the web page')).toBeNull()
    expect(document.querySelector('[data-icon="battery"]')).not.toBeNull()
  })

  it('draws a low one as low', async () => {
    host.answers.set('deviceTiles.readValues', levels([12]))
    show()

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 12%'))
    expect(document.querySelector('[data-icon="battery-low"]')).not.toBeNull()
  })

  it('says a level the hub has no number for is not known, never zero', async () => {
    host.answers.set('deviceTiles.readValues', levels([null]))
    show()

    await waitFor(async () => expect(await label('Remote')).toContain('Unknown'))
    expect(screen.queryByText('0%')).toBeNull()
  })

  it('says a read that failed was not read, never zero', async () => {
    host.answers.set('deviceTiles.readValues', () => {
      throw new Error('no answer')
    })
    show()

    await waitFor(async () => expect(await label('Remote')).toContain('Could not be read'), {
      timeout: 3_000,
    })
    expect(screen.queryByText('0%')).toBeNull()
  })

  it('says a device that is away is so, whatever was read before', async () => {
    host.answers.set('deviceTiles.readValues', levels([82]))
    show(offline(4, 'Remote'))

    await waitFor(async () => expect(await label('Remote')).toContain('Not reachable'))
    expect(screen.queryByText('82%')).toBeNull()
  })

  it('goes by the title typed for it, and opens the sheet of its device', async () => {
    host.answers.set('deviceTiles.readValues', levels([82]))
    show(lampOff(4, 'Remote'), 'Handset')

    fireEvent.click(await button('Handset'))
    await screen.findByRole('dialog', { name: 'Remote' }, { timeout: 3_000 })
    expect(host.sent).toHaveLength(0)
  })
})
