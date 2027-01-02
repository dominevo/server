/**
 * Adding tiles while a dashboard is arranged (planning#1695): one entry for each device the person may
 * see, drawn as the tile it would be, several at once, at the end of the section and in the draft only.
 */
import type { TileSections } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { camera, lampOff, playerPlaying } from '../../dashboards/__fixtures__/tiles'
import { deviceWidgetOf } from '../../dashboards/model/device-start'
import {
  ADD_PAGE_SIZE,
  candidatesIn,
  candidatesOf,
  endPlaces,
  matching,
  pageOf,
} from '../edit/add/candidates'
import { fittedScale } from '../edit/add/FittedTiles'
import { listedSizeOf, listedStartOf } from '../edit/add/listed-start'
import { scaleOfTile } from '../edit/sizes'
import { open } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'

beforeEach(() => resetHost())
afterEach(cleanup)

const SECTIONS: TileSections = {
  cameras: [],
  devices: [1, 2, 30, 4],
  locations: [{ id: 'living', name: 'Living room', icon: 'sofa', deviceIds: [1, 30] }],
  // 30 is an appliance: it stands for its children, and 31 is the one it is drawn as.
  containers: [{ id: 30, primaryChildId: 31, childIds: [31, 32] }],
}

describe('what can be added', () => {
  it('lists a container once, as its main child, and none of its children', () => {
    expect(candidatesOf(SECTIONS)).toEqual([
      { id: 1, deviceId: 1 },
      { id: 2, deviceId: 2 },
      { id: 30, deviceId: 31 },
      { id: 4, deviceId: 4 },
    ])
  })

  it('lists a room by what the hub put in it, and says when there is no such room', () => {
    expect(candidatesIn(SECTIONS, 'living')?.map(({ id }) => id)).toEqual([1, 30])
    expect(candidatesIn(SECTIONS, 'attic')).toBeNull()
  })

  it('shows twenty at a time and never a page past the last', () => {
    const all = Array.from({ length: 45 }, (_, i) => i)
    expect(pageOf(all, 0).shown).toHaveLength(ADD_PAGE_SIZE)
    expect(pageOf(all, 9)).toMatchObject({ page: 2, pages: 3, shown: [40, 41, 42, 43, 44] })
  })

  it('finds by name, forgiving a slip, and a name not read yet answers nothing', () => {
    const names = new Map([
      [1, 'Sofa lamp'],
      [2, 'Kitchen fan'],
    ])
    const found = matching([1, 2, 3], (id) => names.get(id), 'kitchn')
    expect(found).toEqual([2])
  })

  it('puts new tiles after the last one: beside it where there is room, else under everything', () => {
    const items = [
      { x: 0, y: 0, w: 2, h: 1 },
      { x: 2, y: 0, w: 2, h: 1 },
      { x: 0, y: 1, w: 2, h: 1 },
    ]
    const small = { w: 2, h: 1 }
    expect(endPlaces(items, [small, small, { w: 4, h: 2 }], 4)).toEqual([
      { x: 2, y: 1 },
      { x: 0, y: 2 },
      { x: 0, y: 3 },
    ])
  })
})

describe('how a device is listed', () => {
  const PLAIN = { readsHistory: false, readsCard: false, hasRemote: false }
  const listed = (tile: ReturnType<typeof lampOff>) => {
    const start = listedStartOf(deviceWidgetOf(tile.authority), tile, PLAIN)
    const size = listedSizeOf(scaleOfTile(start.widget, tile, start.style), 4)
    return { style: start.style, widgetId: start.widget.widgetId, size }
  }

  it('starts a lamp and a player as their plain tile, half the page wide', () => {
    expect(listed(lampOff(1))).toEqual({
      style: 'simple',
      widgetId: 'device-tile',
      size: { w: 2, h: 1 },
    })
    expect(listed(playerPlaying(4))).toMatchObject({ style: 'simple', size: { w: 2, h: 1 } })
  })

  it('starts a camera as its picture, no wider than half the page', () => {
    expect(listed(camera(9))).toEqual({ style: 'image', widgetId: 'camera', size: { w: 2, h: 2 } })
  })

  it('makes the tiles smaller by what the sheet is narrower than the page, and never larger', () => {
    expect(fittedScale(null, 358)).toBe(1)
    expect(fittedScale(400, 358)).toBe(1)
    expect(fittedScale(179, 358)).toBe(0.5)
  })
})

const TILES = [
  lampOff(1, 'Sofa'),
  lampOff(2, 'Hall'),
  { ...lampOff(31, 'Heater plug'), name: 'Heater plug' },
  lampOff(4, 'Desk'),
]

interface Hub {
  sections: () => unknown
  readonly asked: number[][]
  readonly updates: unknown[]
}

function serve(extra: readonly number[] = []): Hub {
  const content = {
    version: 1,
    title: 'Home',
    pages: [
      {
        id: 'pageone1',
        title: 'Home',
        sections: [
          {
            id: 'sectone1',
            title: 'Living room',
            locationId: 'living',
            widgets: [
              { id: 'widlamp1', source: 'core', widgetId: 'device-tile', devices: [1], config: {} },
              { id: 'widhall1', source: 'core', widgetId: 'device-tile', devices: [2], config: {} },
              { id: 'widdesk1', source: 'core', widgetId: 'device-tile', devices: [4], config: {} },
            ],
          },
        ],
        layouts: {
          phone: {
            sections: [
              {
                id: 'sectone1',
                x: 0,
                y: 0,
                w: 4,
                // A place is free under the first tile: what is added must not take it.
                widgets: [
                  { id: 'widlamp1', x: 0, y: 0, w: 2, h: 1 },
                  { id: 'widhall1', x: 2, y: 0, w: 2, h: 3 },
                  { id: 'widdesk1', x: 0, y: 3, w: 4, h: 1 },
                ],
              },
            ],
          },
        },
      },
    ],
  }
  const held = {
    id: 'home',
    ownerUserId: 'u',
    access: 'owner',
    revision: 1,
    updatedAt: 1,
    updatedBy: 'u',
  }
  const hub: Hub = {
    sections: () => ({ ...SECTIONS, devices: [...SECTIONS.devices, ...extra] }),
    asked: [],
    updates: [],
  }
  host.answers.set('dashboards.list', () => [
    { ...held, title: 'Home', pages: [{ id: 'pageone1', title: 'Home' }] },
  ])
  host.answers.set('dashboards.get', () => ({ status: 'ok', dashboard: { ...held, content } }))
  host.answers.set('deviceTiles.getTiles', (input) => {
    const ids: readonly number[] = Reflect.get(Object(input), 'deviceIds')
    hub.asked.push([...ids])
    return {
      unchanged: false,
      revision: 'r',
      tiles: ids.map((id) =>
        id === 30
          ? { ...lampOff(31, 'Heater'), name: 'Heater' }
          : (TILES.find((one) => one.authority === id) ??
            (id >= 100 ? lampOff(id, `Lamp ${id}`) : null)),
      ),
    }
  })
  host.answers.set('deviceTiles.listSections', () => hub.sections())
  host.commands.set('dashboards.update', (input) => {
    const sent = Reflect.get(Object(input), 'content')
    hub.updates.push(sent)
    return { status: 'saved', dashboard: { ...held, revision: 2, content: sent } }
  })
  return hub
}

async function adding(hub: Hub): Promise<HTMLElement> {
  void hub
  open()
  fireEvent.click(await screen.findByTestId('edit-dashboard', {}, { timeout: 3_000 }))
  fireEvent.click(await screen.findByRole('button', { name: 'Add to Living room' }))
  return screen.findByTestId('add-sheet')
}
const chip = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}
const preview = (id: number): Promise<HTMLElement> => screen.findByTestId(`add-device-${id}`)

describe('the Add sheet', () => {
  it('draws the devices of the section room as tiles, a container under its own name', async () => {
    const hub = serve()
    await adding(hub)
    expect(within(await preview(1)).getByText('Sofa')).toBeTruthy()
    expect(within(await preview(30)).getByText('Heater')).toBeTruthy()
    expect(screen.queryByTestId('add-device-2')).toBeNull()
    expect(screen.queryByTestId('add-device-31')).toBeNull()
    chip('Whole house')
    expect(within(await preview(2)).getByText('Hall')).toBeTruthy()
  })

  it('adds what was chosen at the end of the section, and only when the dashboard is saved', async () => {
    const hub = serve()
    await adding(hub)
    fireEvent.click(await preview(30))
    chip('Whole house')
    fireEvent.click(await preview(4))
    expect((await preview(4)).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 tiles' }))
    await waitFor(() => expect(screen.queryByTestId('add-sheet')).toBeNull())
    expect(hub.updates).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const [page] = Reflect.get(Object(hub.updates[0]), 'pages')
    const widgets: { id: string; devices: number[]; widgetId: string }[] = page.sections[0].widgets
    // The container is put on the page as its main child, never as itself.
    expect(widgets.map(({ devices }) => devices)).toEqual([[1], [2], [4], [31], [4]])
    const places: { id: string; x: number; y: number }[] = page.layouts.phone.sections[0].widgets
    const placeOf = (at: number) => places.find(({ id }) => id === widgets[at]?.id)
    // After the tile that was there, in the order they were chosen: never in the free place before it.
    expect(placeOf(2)).toMatchObject({ x: 0, y: 3 })
    expect(placeOf(3)).toMatchObject({ x: 0, y: 4 })
    expect(placeOf(4)).toMatchObject({ x: 2, y: 4 })
    // A preview was pressed twice and a device was never asked to do anything.
    expect(host.attempts.filter((path) => path !== 'dashboards.update')).toEqual([])
  })

  it('drops what was added when the changes are discarded', async () => {
    const hub = serve()
    await adding(hub)
    fireEvent.click(await preview(30))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 tile' }))
    await waitFor(() => expect(screen.queryByTestId('add-sheet')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    // It asks, so what was added was in the draft; and agreeing leaves the page as it was saved.
    await waitFor(() => expect(host.confirms).toEqual(['Discard your changes?']))
    fireEvent.click(await screen.findByTestId('edit-dashboard'))
    await screen.findByRole('button', { name: 'Add to Living room' })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await screen.findByTestId('edit-dashboard')
    expect(hub.updates).toEqual([])
  })

  it('reads a long house twenty devices at a time, in one call each', async () => {
    const hub = serve(Array.from({ length: 45 }, (_, i) => 100 + i))
    await adding(hub)
    chip('Whole house')
    await preview(100)
    expect(screen.getAllByTestId(/^add-device-/)).toHaveLength(ADD_PAGE_SIZE)
    expect(screen.queryByTestId('add-device-116')).toBeNull()
    // No call names more devices than the results on screen and the page under them hold.
    expect(Math.max(...hub.asked.map((ids) => ids.length))).toBeLessThanOrEqual(ADD_PAGE_SIZE + 2)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await preview(116)
    expect(screen.queryByTestId('add-device-100')).toBeNull()
  })

  it('finds a device by its name in the whole house', async () => {
    const hub = serve(Array.from({ length: 45 }, (_, i) => 100 + i))
    await adding(hub)
    chip('Whole house')
    await preview(100)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'lamp 144' } })
    await preview(144)
    expect(screen.getAllByTestId(/^add-device-/)).toHaveLength(1)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz' } })
    expect(await screen.findByText('Nothing matches “zzzz”.')).toBeTruthy()
  })

  it('never calls an unanswered or a failed list "no devices"', async () => {
    const hub = serve()
    hub.sections = () => new Promise(() => {})
    await adding(hub)
    expect(await screen.findByText('Reading the devices…')).toBeTruthy()
    expect(screen.queryByText('There is no device here for you.')).toBeNull()
    cleanup()
    resetHost()
    const broken = serve()
    broken.sections = () => {
      throw new Error('away')
    }
    await adding(broken)
    expect(
      await screen.findByText('The devices could not be read.', {}, { timeout: 4_000 }),
    ).toBeTruthy()
    expect(screen.queryByText('There is no device here for you.')).toBeNull()
    cleanup()
    resetHost()
    const bare = serve()
    bare.sections = () => ({ cameras: [], devices: [], locations: [], containers: [] })
    await adding(bare)
    expect(await screen.findByText('There is no device here for you.')).toBeTruthy()
  })

  it('offers the widgets the app draws, and adds one', async () => {
    const hub = serve()
    await adding(hub)
    chip('Widgets')
    fireEvent.click(await screen.findByTestId('add-widget-clock'))
    expect(screen.queryByTestId('add-widget-auto-list')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 tile' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const [page] = Reflect.get(Object(hub.updates[0]), 'pages')
    expect(page.sections[0].widgets.at(-1)).toMatchObject({ widgetId: 'clock', devices: [] })
  })

  it('offers what needs a hand drawn from an invented house: the hub is asked nothing for it', async () => {
    await adding(serve())
    chip('Widgets')
    const offered = await screen.findByTestId('add-widget-attention')
    expect(within(offered).getByText('Cellar door')).toBeTruthy()
    expect(within(offered).getByText('4%')).toBeTruthy()
    expect(host.calls).not.toContain('deviceTiles.getDeviceAttention')
  })

  it('offers the tile of the system to an administrator only', async () => {
    await adding(serve())
    chip('Widgets')
    await screen.findByTestId('add-widget-attention')
    expect(screen.queryByTestId('add-widget-system')).toBeNull()
    cleanup()
    resetHost()
    const hub = serve()
    await adding(hub)
    act(() => change({ admin: true }))
    chip('Widgets')
    const offered = await screen.findByTestId('add-widget-system')
    // The invented summary: a count for each part, and no read of the hub.
    expect(within(offered).getByLabelText('batteries, 3')).toBeTruthy()
    expect(host.calls).not.toContain('deviceTiles.getSystemSummary')
    fireEvent.click(offered)
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 tile' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const [page] = Reflect.get(Object(hub.updates[0]), 'pages')
    expect(page.sections[0].widgets.at(-1)).toMatchObject({ widgetId: 'system', devices: [] })
  })
})

describe('the settings of a tile', () => {
  /** Adds the widget offered under `id`, chooses it on the page and opens its settings. */
  async function settingsOf(id: string): Promise<HTMLElement> {
    fireEvent.click(await screen.findByTestId(`add-widget-${id}`))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 tile' }))
    await waitFor(() => expect(screen.queryByTestId('add-sheet')).toBeNull())
    const tiles = screen.getAllByTestId(/^arrange-/)
    const added = tiles.at(-1)
    if (added === undefined) throw new Error('nothing was added')
    fireEvent.click(added)
    fireEvent.click(
      within(await screen.findByTestId('selection-bar')).getByRole('button', { name: 'Settings' }),
    )
    return screen.findByTestId('settings-sheet')
  }
  const lastWidget = (hub: Hub): unknown => {
    const [page] = Reflect.get(Object(hub.updates[0]), 'pages')
    return page.sections[0].widgets.at(-1)
  }

  it('sets what a tile of what needs a hand shows and under what a battery is low', async () => {
    const hub = serve()
    await adding(hub)
    chip('Widgets')
    const sheet = await settingsOf('attention')
    expect(within(sheet).getByRole('button', { name: 'To fix', pressed: true })).toBeTruthy()
    expect(
      within(sheet).getByRole('button', { name: 'As the notifications', pressed: true }),
    ).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Batteries' }))
    fireEvent.click(within(sheet).getByRole('button', { name: '30%' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(lastWidget(hub)).toMatchObject({
      widgetId: 'attention',
      config: { show: 'batteries', batteryPercent: 30 },
    })
  })

  it('asks no threshold of a tile that shows no battery', async () => {
    await adding(serve())
    chip('Widgets')
    const sheet = await settingsOf('attention')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Offline' }))
    expect(within(sheet).queryByRole('button', { name: '30%' })).toBeNull()
  })

  it('sets which view the tile of the system shows', async () => {
    const hub = serve()
    await adding(hub)
    act(() => change({ admin: true }))
    chip('Widgets')
    const sheet = await settingsOf('system')
    expect(within(sheet).getByRole('button', { name: 'System', pressed: true })).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Recordings' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(lastWidget(hub)).toMatchObject({ widgetId: 'system', config: { view: 'recordings' } })
  })

  it('offers no settings for a tile that has none', async () => {
    await adding(serve())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByTestId('arrange-widlamp1'))
    const bar = within(await screen.findByTestId('selection-bar'))
    expect(bar.queryByRole('button', { name: 'Settings' })).toBeNull()
  })
})
