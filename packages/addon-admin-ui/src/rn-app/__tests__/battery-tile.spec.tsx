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

interface Cell {
  readonly level: number | null
  readonly chargeState?: string
  readonly binary?: boolean
}

/** One device: what its battery says, field by field as it is asked. */
const battery = (cell: Cell) => (input: unknown) => {
  const items: readonly unknown[] = Reflect.get(Object(input), 'items')
  return {
    items: items.map((one) => {
      const path: string = Reflect.get(Object(one), 'path')
      const value = path === 'level' ? cell.level : (Reflect.get(cell, path) ?? null)
      return { value, quantity: null, display: null }
    }),
  }
}
const levels = ([level = null]: readonly (number | null)[]) => battery({ level })

const fill = (): string | undefined => {
  const style = screen.queryByTestId('tile-fill')?.getAttribute('data-style')
  return style ? JSON.parse(style).width : undefined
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

  it('fills its tile as far as the battery is full', async () => {
    host.answers.set('deviceTiles.readValues', levels([76]))
    show()

    await waitFor(() => expect(fill()).toBe('76%'))
  })

  it('fills nothing while the level is not known', async () => {
    host.answers.set('deviceTiles.readValues', levels([null]))
    show()

    await waitFor(async () => expect(await label('Remote')).toContain('Unknown'))
    expect(fill()).toBeUndefined()
  })

  it('says that it charges, and that it is full, where the device says so', async () => {
    host.answers.set('deviceTiles.readValues', battery({ level: 76, chargeState: 'charging' }))
    show()
    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 76%, charging'))
    cleanup()
    resetHost()

    host.answers.set('deviceTiles.readValues', battery({ level: 100, chargeState: 'full' }))
    show()
    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 100%, full'))
  })

  it('says nothing of charging for a cell that is idle or does not tell', async () => {
    host.answers.set('deviceTiles.readValues', battery({ level: 76, chargeState: 'idle' }))
    show()

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 76%'))
  })

  it('draws a source of two words as a word, with no number and no bar', async () => {
    host.answers.set('deviceTiles.readValues', battery({ level: 10, binary: true }))
    show()

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, Low'))
    expect(fill()).toBeUndefined()
    expect(screen.queryByText('10%')).toBeNull()
  })
})

const COLOURS = { danger: '#danger', warning: '#warning', success: '#success', info: '#info' }

const fillColour = (): string | undefined => {
  const style = screen.queryByTestId('tile-fill-colour')?.getAttribute('data-style')
  return style ? JSON.parse(style).backgroundColor : undefined
}

describe('the tone of the battery widget', () => {
  it.each([
    [15, '#danger', 'battery-low'],
    [20, '#danger', 'battery-low'],
    [35, '#warning', 'battery-low'],
    [76, '#success', 'battery'],
  ])('is the web widget one at %i %%', async (level, colour, icon) => {
    host.colors = COLOURS
    host.answers.set('deviceTiles.readValues', levels([level]))
    show()

    await waitFor(() => expect(fillColour()).toBe(colour))
    expect(document.querySelector(`[data-icon="${icon}"]`)).not.toBeNull()
  })
})

describe('a battery that was not read', () => {
  const notRead = { value: null, quantity: null, display: null, reason: 'read-failed' }

  it('says so, not that it is unknown, and is read again at a press', async () => {
    let failing = true
    host.answers.set('deviceTiles.readValues', (input) => {
      if (!failing) return levels([82])(input)
      const items: readonly unknown[] = Reflect.get(Object(input), 'items')
      return { items: items.map(() => notRead) }
    })
    show()

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, Could not be read'))
    failing = false
    fireEvent.click(await button('Remote'))

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 82%'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is read again at a press where the whole read failed', async () => {
    let failing = true
    host.answers.set('deviceTiles.readValues', (input) => {
      if (failing) throw new Error('no answer')
      return levels([82])(input)
    })
    show()

    await waitFor(async () => expect(await label('Remote')).toContain('Could not be read'), {
      timeout: 3_000,
    })
    failing = false
    fireEvent.click(await button('Remote'))

    await waitFor(async () => expect(await label('Remote')).toBe('Remote, 82%'))
  })
})
