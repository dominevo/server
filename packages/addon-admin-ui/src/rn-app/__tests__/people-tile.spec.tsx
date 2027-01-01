// @vitest-environment jsdom
/** Who is at home as a tile: an initial and a place for each person, and never a guess. */
import type { DeviceTile } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { tile } from '../../dashboards/__fixtures__/tiles'
import { button, open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const KEYS = {
  Home: 'vocab:hero.sensors.presence.title.home',
  Away: 'vocab:hero.sensors.presence.title.away',
} as const

const somebody = (id: number, name: string, where: string): DeviceTile =>
  tile(id, {
    name,
    kind: 'sensor-binary',
    role: 'presence',
    state: 'on',
    stateText: {
      key: where === 'Home' || where === 'Away' ? KEYS[where] : 'vocab:zone',
      params: {},
      text: where,
    },
  })

const registered = (ids: readonly number[]) => () =>
  ids.map((id) => ({
    id,
    stableId: `p${id}`,
    name: `Person ${id}`,
    type: 'presence',
    role: null,
    disabled: false,
    addonId: 'x',
    online: true,
    location: null,
    parentDeviceId: null,
    features: [],
    isCamera: false,
    config: {},
  }))

function show(tiles: readonly DeviceTile[], title?: string): void {
  servePage(tiles, [widget('people001', 'people', [], title ? { title } : {})], { w: 4, h: 1 })
  open()
}

function household(tiles: readonly DeviceTile[]): void {
  host.answers.set('deviceManager.listAll', registered(tiles.map((one) => one.authority)))
  host.answers.set('places.list', () => [])
}

const HOUSE = [
  somebody(1, 'Ada', 'Home'),
  somebody(2, 'Bruno', 'Office'),
  somebody(3, 'Carla', 'Away'),
]

describe('the people widget', () => {
  it('draws each person by their initial with where they are beside', async () => {
    household(HOUSE)
    show(HOUSE)

    expect((await button('Ada')).getAttribute('aria-label')).toBe('Ada, At home')
    expect((await button('Bruno')).getAttribute('aria-label')).toBe('Bruno, Office')
    expect((await button('Carla')).getAttribute('aria-label')).toBe('Carla, Out')
    expect(screen.getAllByTestId('person-initial').map((one) => one.textContent)).toEqual([
      'A',
      'B',
      'C',
    ])
    expect(screen.queryByText('Opens on the web page')).toBeNull()
  })

  it('says somebody whose device is away is not known, never out', async () => {
    const tiles = [tile(1, { name: 'Ada', kind: 'sensor-binary', state: 'offline' })]
    household(tiles)
    show(tiles)

    expect((await button('Ada')).getAttribute('aria-label')).toBe('Ada, Unknown')
  })

  it('opens the sheet of the person pressed', async () => {
    household(HOUSE)
    show(HOUSE)

    fireEvent.click(await button('Bruno'))
    await screen.findByRole('dialog', { name: 'Bruno' }, { timeout: 3_000 })
    expect(host.sent).toHaveLength(0)
  })

  it('says a household that could not be read was not read, and reads it again', async () => {
    host.answers.set('places.list', () => [])
    host.answers.set('deviceManager.listAll', () => {
      throw new Error('no answer')
    })
    show(HOUSE, 'Family')

    const tile = await button('Family')
    await waitFor(() => expect(tile.getAttribute('aria-label')).toContain('Could not be read'), {
      timeout: 3_000,
    })
    expect(screen.queryByText('Nobody to show')).toBeNull()
    household(HOUSE)
    fireEvent.click(tile)
    await button('Ada')
  })

  it('says there is nobody only when the hub answered so', async () => {
    household([])
    show([], 'Family')

    await waitFor(async () =>
      expect((await button('Family')).getAttribute('aria-label')).toContain('Nobody to show'),
    )
  })
})
