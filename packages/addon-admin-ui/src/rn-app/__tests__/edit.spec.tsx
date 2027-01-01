/**
 * Arranging a dashboard on the phone (planning#1695): it works on a draft, a tap chooses and commands
 * nothing, what was not touched is sent back as it was read, and a save that did not happen keeps the
 * draft and says why.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { lampOff, lockLocked, playerPlaying, scene } from '../../dashboards/__fixtures__/tiles'
import { dialog, open } from './command-screen'
import {
  change,
  commandError,
  type EditGridStubProps,
  host,
  resetHost,
} from './host-stubs/viewer-kit'

beforeEach(() => resetHost())
afterEach(cleanup)

const TILES = [
  lampOff(1, 'Sofa'),
  lockLocked(2, 'Front door'),
  scene(3, 'Good night'),
  playerPlaying(4, 'TV'),
]

const widget = (id: string, widgetId: string, devices: number[], more: object = {}) => ({
  id,
  source: 'core',
  widgetId,
  devices,
  config: {},
  ...more,
})

/** Everything a phone of today does not arrange, and fields no version of today knows. */
const RICH = {
  version: 1,
  title: 'Home',
  fromLater: { kept: true },
  pages: [
    {
      id: 'pageone1',
      title: 'Home',
      background: 'dusk',
      pageOfLater: ['kept'],
      chips: [{ id: 'chipchip001', source: 'device', devices: [1], tap: 'action', chipOfLater: 1 }],
      sections: [
        {
          id: 'sectone1',
          title: 'Living room',
          sectionOfLater: 'kept',
          widgets: [
            widget('widlamp1', 'device-tile', [1], {
              second: { device: 4 },
              widgetOfLater: { a: 1 },
            }),
            widget('widlock1', 'device-tile', [2], {
              config: { title: 'Door', keptSetting: [1, 2] },
            }),
            widget('widscen1', 'scene-button', [3]),
            widget('widplay1', 'media-player', [4], {
              look: { style: 'remote' },
              config: { keys: ['up'] },
            }),
            widget('widlater', 'widget-of-later', [], { config: { anything: { deep: true } } }),
          ],
        },
      ],
      layouts: {
        phone: {
          layoutOfLater: 'kept',
          sections: [
            {
              id: 'sectone1',
              x: 0,
              y: 0,
              w: 4,
              posOfLater: 'kept',
              widgets: [
                { id: 'widlamp1', x: 0, y: 0, w: 2, h: 1, itemOfLater: 'kept' },
                { id: 'widlock1', x: 2, y: 0, w: 2, h: 1 },
                { id: 'widscen1', x: 0, y: 1, w: 2, h: 1 },
                { id: 'widlater', x: 2, y: 1, w: 2, h: 1 },
                { id: 'widplay1', x: 0, y: 2, w: 4, h: 4 },
              ],
            },
          ],
        },
        desktop: {
          sections: [
            {
              id: 'sectone1',
              x: 0,
              y: 0,
              w: 12,
              widgets: [
                { id: 'widlamp1', x: 0, y: 0, w: 3, h: 1 },
                { id: 'widlock1', x: 3, y: 0, w: 3, h: 1 },
                { id: 'widscen1', x: 6, y: 0, w: 3, h: 1 },
                { id: 'widlater', x: 9, y: 0, w: 3, h: 1 },
                { id: 'widplay1', x: 0, y: 1, w: 4, h: 4 },
              ],
            },
          ],
        },
      },
    },
  ],
}

/** The same with a second page, which has a field of a later version too. */
const TWO_PAGES = {
  ...RICH,
  pages: [
    ...RICH.pages,
    {
      id: 'pagetwo1',
      title: 'Upstairs',
      pageOfLater: 'kept',
      sections: [
        { id: 'sectup01', title: 'Hall', widgets: [widget('widupst1', 'device-tile', [2])] },
      ],
      layouts: {
        phone: {
          sections: [
            {
              id: 'sectup01',
              x: 0,
              y: 0,
              w: 4,
              widgets: [{ id: 'widupst1', x: 0, y: 0, w: 2, h: 1 }],
            },
          ],
        },
        desktop: {
          sections: [
            {
              id: 'sectup01',
              x: 0,
              y: 0,
              w: 12,
              widgets: [{ id: 'widupst1', x: 0, y: 0, w: 3, h: 1 }],
            },
          ],
        },
      },
    },
  ],
}

interface Hub {
  access: 'owner' | 'edit' | 'view'
  revision: number
  content: unknown
  /** What each `update` was asked. */
  readonly updates: {
    readonly id: unknown
    readonly baseRevision: unknown
    readonly content: unknown
  }[]
  /** What the next `update` is answered; absent, it is saved. */
  answer: ((input: object) => unknown) | null
}

function serve(content: { pages: { id: string; title: string }[] } = RICH): Hub {
  const hub: Hub = { access: 'owner', revision: 1, content, updates: [], answer: null }
  const held = () => ({
    id: 'home',
    ownerUserId: 'u',
    access: hub.access,
    revision: hub.revision,
    updatedAt: 1,
    updatedBy: 'u',
    content: hub.content,
  })
  host.answers.set('dashboards.list', () => [
    {
      ...held(),
      content: undefined,
      title: 'Home',
      pages: content.pages.map(({ id, title }) => ({ id, title })),
    },
  ])
  host.answers.set('dashboards.get', () => ({ status: 'ok', dashboard: held() }))
  host.answers.set('deviceTiles.getTiles', (input) => {
    const ids: readonly number[] = Reflect.get(Object(input), 'deviceIds')
    return {
      unchanged: false,
      revision: 'r',
      tiles: ids.map((id) => TILES.find((one) => one.authority === id) ?? null),
    }
  })
  host.answers.set('deviceTiles.listSections', () => ({
    cameras: [],
    devices: [],
    locations: [],
    containers: [],
  }))
  host.commands.set('dashboards.update', (input) => {
    const asked = Object(input)
    hub.updates.push({
      id: Reflect.get(asked, 'id'),
      baseRevision: Reflect.get(asked, 'baseRevision'),
      content: Reflect.get(asked, 'content'),
    })
    if (hub.answer) return hub.answer(asked)
    hub.revision += 1
    hub.content = Reflect.get(asked, 'content')
    return { status: 'saved', dashboard: held() }
  })
  return hub
}

const grid = (): EditGridStubProps => {
  if (!host.grid) throw new Error('no page is being arranged')
  return host.grid
}
const box = (id: string) => {
  const found = grid().items.find((one) => one.id === id)
  if (!found) throw new Error(`no tile ${id} in the grid`)
  return found
}
/** Lets `id` go where `onto` stands. */
const carry = (id: string, onto: string): void => {
  const from = box(id)
  const to = box(onto)
  act(() => grid().onDrop(id, { dx: to.left - from.left, dy: to.top - from.top }))
}
async function arrange(content: Parameters<typeof serve>[0] = RICH): Promise<Hub> {
  const hub = serve(content)
  open()
  fireEvent.click(await screen.findByTestId('edit-dashboard', {}, { timeout: 3_000 }))
  await screen.findByTestId('arrange')
  await waitFor(() =>
    expect(within(screen.getByTestId('arrange-widlamp1')).getByText('Sofa')).toBeTruthy(),
  )
  return hub
}
const done = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
}
const discard = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
}
const commands = (): string[] => host.attempts.filter((path) => path !== 'dashboards.update')

/** The places of the phone layout of what was sent, by widget. */
function phonePlaces(content: unknown): Record<string, string> {
  const page = Object(Reflect.get(Object(content), 'pages'))[0]
  const sections: { widgets: { id: string; x: number; y: number; w: number; h: number }[] }[] =
    page.layouts.phone.sections
  return Object.fromEntries(
    sections.flatMap(({ widgets }) =>
      widgets.map(({ id, x, y, w, h }) => [id, `${x},${y} ${w}x${h}`]),
    ),
  )
}

/** `content` with the layouts taken out: everything a move may not touch. */
function withoutLayouts(content: unknown): unknown {
  const copy = structuredClone(content)
  for (const page of Object(Reflect.get(Object(copy), 'pages'))) {
    for (const layout of Object.values<{ sections: { widgets: object[] }[] }>(page.layouts)) {
      for (const section of layout.sections) {
        section.widgets = section.widgets.map((item) => ({ ...item, x: 0, y: 0 }))
        section.widgets.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      }
    }
  }
  return copy
}

describe('who arranges', () => {
  it('offers it to a person who may change the dashboard, and not to one who only looks', async () => {
    const hub = serve()
    hub.access = 'view'
    open()
    await screen.findByTestId('cell-widlamp1', {}, { timeout: 3_000 })
    expect(screen.queryByTestId('edit-dashboard')).toBeNull()
    cleanup()
    hub.access = 'edit'
    open()
    expect(await screen.findByTestId('edit-dashboard', {}, { timeout: 3_000 })).toBeTruthy()
  })
})

describe('a tap while arranging', () => {
  it.each([
    ['a light', 'widlamp1', 'Sofa'],
    ['a lock', 'widlock1', 'Door'],
    ['a scene', 'widscen1', 'Good night'],
  ])('chooses %s and sends it nothing', async (_what, id, name) => {
    await arrange()
    const tile = screen.getByTestId(`arrange-${id}`)
    // The host lets no touch through to what a tile draws; this one does, and still nothing leaves.
    for (const inside of within(tile).queryAllByRole('button')) fireEvent.click(inside)
    fireEvent.click(within(tile).getByText(name))
    fireEvent.click(tile)
    await act(async () => new Promise((passed) => setTimeout(passed, 50)))
    expect(tile.getAttribute('aria-selected')).toBe('true')
    expect(host.attempts).toEqual([])
    expect(host.sent).toEqual([])
    expect(dialog()).toBeNull()
    expect(host.confirms).toEqual([])
  })

  it('sends the same press as a command once the page is only looked at again', async () => {
    await arrange()
    discard()
    const cell = await screen.findByTestId('cell-widlamp1')
    fireEvent.click(await within(cell).findByRole('button', { name: /^Sofa/ }))
    await waitFor(() => expect(commands()).toEqual(['deviceTiles.run']))
  })
})

describe('the draft', () => {
  it('writes nothing before Done, then the moved layout with every other field as it was read', async () => {
    const hub = await arrange()
    carry('widlamp1', 'widlock1')
    await waitFor(() => expect(box('widlamp1').left).toBeGreaterThan(0))
    expect(host.attempts).toEqual([])
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const [sent] = hub.updates
    expect(sent?.id).toBe('home')
    expect(sent?.baseRevision).toBe(1)
    expect(phonePlaces(sent?.content).widlamp1).toBe('2,0 2x1')
    expect(phonePlaces(sent?.content).widlock1).not.toBe(phonePlaces(RICH).widlock1)
    // Chips, background, second value, remote settings, the unknown widget and every unknown field.
    expect(withoutLayouts(sent?.content)).toEqual(withoutLayouts(RICH))
    // Saved: the dashboard is looked at again.
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
  })

  it('leaves without a word when nothing was changed, and asks before changes are given up', async () => {
    const hub = await arrange()
    discard()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(host.confirms).toEqual([])
    fireEvent.click(await screen.findByTestId('edit-dashboard'))
    await screen.findByTestId('arrange')
    carry('widlamp1', 'widlock1')
    host.confirmAnswer = false
    discard()
    await waitFor(() => expect(host.confirms).toEqual(['Discard your changes?']))
    expect(screen.getByTestId('arrange')).toBeTruthy()
    expect(box('widlamp1').left).toBeGreaterThan(0)
    host.confirmAnswer = true
    discard()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
  })

  it('answers the shell Back as Discard: asks before changes are given up, and stays in the app', async () => {
    const hub = await arrange()
    carry('widlamp1', 'widlock1')
    await waitFor(() => expect(box('widlamp1').left).toBeGreaterThan(0))
    host.confirmAnswer = false
    let stayed: boolean | undefined
    act(() => void (stayed = host.back?.()))
    // Back did not leave the app, and the draft is still there.
    expect(stayed).toBe(true)
    await waitFor(() => expect(host.confirms).toEqual(['Discard your changes?']))
    expect(screen.getByTestId('arrange')).toBeTruthy()
    expect(box('widlamp1').left).toBeGreaterThan(0)
    host.confirmAnswer = true
    act(() => void host.back?.())
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
    // Looked at again: Back is the shell's own.
    expect(host.back).toBeNull()
  })

  it('takes the chosen tile off at Remove, and off the hub only at Done', async () => {
    const hub = await arrange()
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    fireEvent.click(screen.getByTestId('arrange-widscen1'))
    const bar = screen.getByTestId('selection-bar')
    expect(
      within(bar)
        .getAllByRole('button')
        .map((one) => one.textContent),
    ).toEqual(['Style', 'Name', 'When', 'Remove'])
    fireEvent.click(within(bar).getByRole('button', { name: 'Remove' }))
    expect(screen.queryByTestId('arrange-widscen1')).toBeNull()
    expect(hub.updates).toEqual([])
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(JSON.stringify(hub.updates[0]?.content)).not.toContain('widscen1')
    expect(JSON.stringify(hub.updates[0]?.content)).toContain('widlater')
  })
})

describe('the canvas and the pages while arranging', () => {
  it('lets the chosen tile go at a tap beside the tiles, and a tap on a tile still chooses it', async () => {
    await arrange()
    fireEvent.click(screen.getByTestId('arrange-widscen1'))
    expect(screen.getByTestId('selection-bar')).toBeTruthy()
    fireEvent.click(screen.getByTestId('edit-canvas'))
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    fireEvent.click(screen.getByTestId('arrange-widlamp1'))
    expect(screen.getByTestId('selection-bar')).toBeTruthy()
    expect(commands()).toEqual([])
  })

  it('shows another page without asking or saving, and Done sends what was arranged on each', async () => {
    const hub = await arrange(TWO_PAGES)
    fireEvent.click(screen.getByTestId('arrange-widscen1'))
    fireEvent.click(
      within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Remove' }),
    )
    fireEvent.click(screen.getByRole('tab', { name: 'Upstairs' }))
    await screen.findByTestId('arrange-widupst1')
    expect(dialog()).toBeNull()
    expect(hub.updates).toEqual([])
    const field = await sheetOf('widupst1', 'Name')
    // While a name is typed there is one thing to end: the pages are not offered.
    expect(screen.queryByRole('tab')).toBeNull()
    fireEvent.change(within(field).getByLabelText('Name on this dashboard'), {
      target: { value: 'Landing' },
    })
    done()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    // Back on the first page: what was taken off there is still off.
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }))
    await screen.findByTestId('arrange-widlamp1')
    expect(screen.queryByTestId('arrange-widscen1')).toBeNull()
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const sent = structuredClone(TWO_PAGES)
    const [first, second] = sent.pages
    if (!first || !second) throw new Error('two pages')
    const named = second.sections[0]?.widgets[0]
    if (named) named.config = { title: 'Landing' }
    const asked = Object(hub.updates[0]?.content)
    // The second page is what was read, with the one name; its field of a later version is there.
    expect(asked.pages[1]).toEqual(second)
    expect(JSON.stringify(asked.pages[0])).not.toContain('widscen1')
    expect(JSON.stringify(asked.pages[0])).toContain('widlater')
    expect(commands()).toEqual([])
  })
})

describe('a save that did not happen', () => {
  it('says that someone saved meanwhile, and overwrites nothing until the person chose', async () => {
    const hub = await arrange()
    const theirs = { ...RICH, title: 'Theirs' }
    const current = () => ({
      id: 'home',
      ownerUserId: 'u',
      access: 'owner',
      revision: 7,
      updatedAt: 2,
      updatedBy: 'someone',
      content: theirs,
    })
    hub.answer = () => ({ status: 'conflict', current: current() })
    carry('widlamp1', 'widlock1')
    done()
    const note = await screen.findByTestId('save-problem')
    expect(note.textContent).toContain('Someone saved this dashboard meanwhile')
    expect(hub.updates).toHaveLength(1)
    // Still arranging, with the draft as it was.
    expect(box('widlamp1').left).toBeGreaterThan(0)
    fireEvent.click(within(note).getByRole('button', { name: 'Keep editing' }))
    expect(screen.queryByTestId('save-problem')).toBeNull()
    expect(hub.updates).toHaveLength(1)
    expect(box('widlamp1').left).toBeGreaterThan(0)
    hub.answer = null
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(2))
    expect(hub.updates[1]?.baseRevision).toBe(7)
    expect(phonePlaces(hub.updates[1]?.content).widlamp1).toBe('2,0 2x1')
  })

  it('gives the draft up for what the hub holds only when the person asks to reload', async () => {
    const hub = await arrange()
    hub.answer = () => ({
      status: 'conflict',
      current: {
        id: 'home',
        ownerUserId: 'u',
        access: 'owner',
        revision: 7,
        updatedAt: 2,
        updatedBy: 'someone',
        content: RICH,
      },
    })
    carry('widlamp1', 'widlock1')
    done()
    const note = await screen.findByTestId('save-problem')
    fireEvent.click(within(note).getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(box('widlamp1').left).toBe(0))
    expect(screen.getByTestId('arrange')).toBeTruthy()
    expect(hub.updates).toHaveLength(1)
  })

  it.each([
    [
      'the hub never answered',
      () => Promise.reject(commandError('unknown')),
      'The hub did not answer',
    ],
    [
      'the hub refused it',
      () => ({ status: 'refused', code: 'not-allowed' }),
      'You may not change',
    ],
    ['it is gone', () => ({ status: 'not-found' }), 'was deleted'],
  ])('keeps the draft when %s', async (_why, answer, words) => {
    const hub = await arrange()
    hub.answer = answer
    carry('widlamp1', 'widlock1')
    done()
    const note = await screen.findByTestId('save-problem')
    expect(note.textContent).toContain('Your changes are still here')
    expect(note.textContent).toContain(words)
    expect(screen.getByTestId('arrange')).toBeTruthy()
    expect(box('widlamp1').left).toBeGreaterThan(0)
  })

  it('says the hub is away when the save never left, and keeps the draft', async () => {
    const hub = await arrange()
    host.commands.delete('dashboards.update')
    carry('widlamp1', 'widlock1')
    done()
    const note = await screen.findByTestId('save-problem')
    expect(note.textContent).toContain('The hub is not connected')
    expect(hub.updates).toEqual([])
    expect(box('widlamp1').left).toBeGreaterThan(0)
  })
})

describe('sizes while arranging', () => {
  it('stretches a tile without a style in whole cells, from its own corner', async () => {
    const hub = await arrange()
    expect(screen.getByTestId('arrange-widlater').dataset.resizable).toBe('true')
    const { width, height } = box('widlater')
    act(() => grid().onResize('widlater', { dx: -width * 0.45, dy: height * 1.2 }))
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(phonePlaces(hub.updates[0]?.content).widlater).toBe('2,1 1x2')
  })
})

/** `content` without where and how large things are: everything a sheet may not touch but its own field. */
function withoutPlaces(content: unknown): unknown {
  const copy = structuredClone(content)
  for (const page of Object(Reflect.get(Object(copy), 'pages'))) {
    for (const layout of Object.values<{ sections: { widgets: object[] }[] }>(page.layouts)) {
      for (const section of layout.sections) {
        section.widgets = section.widgets.map((item) => ({ ...item, x: 0, y: 0, w: 0, h: 0 }))
        section.widgets.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      }
    }
  }
  return copy
}

/** What was read, with one widget changed. */
function richWith(widgetId: string, change: (widget: Record<string, unknown>) => void): unknown {
  const copy = structuredClone(RICH)
  const found = copy.pages[0]?.sections[0]?.widgets.find((one) => one.id === widgetId)
  if (!found) throw new Error(`no widget ${widgetId}`)
  change(found)
  return copy
}

/** Opens a sheet of the bar for a tile. */
async function sheetOf(widgetId: string, entry: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId(`arrange-${widgetId}`))
  fireEvent.click(
    within(await screen.findByTestId('selection-bar')).getByRole('button', { name: entry }),
  )
  // The name is changed on the page itself, not in a sheet.
  const opened = dialog() ?? screen.queryByTestId('name-in-place')
  if (!opened) throw new Error(`no sheet for ${entry}`)
  return opened
}

/** Presses everything a sheet draws of a device: a preview is looked at, and asks nothing of it. */
function pressPreviews(sheet: HTMLElement): void {
  for (const preview of within(sheet).queryAllByTestId('tile-preview')) {
    for (const inside of within(preview).queryAllByRole('button')) fireEvent.click(inside)
    fireEvent.click(preview)
  }
}

function overlaps(content: unknown): string[] {
  const page = Object(Reflect.get(Object(content), 'pages'))[0]
  const found: string[] = []
  for (const section of page.layouts.phone.sections) {
    const items: { id: string; x: number; y: number; w: number; h: number }[] = section.widgets
    for (const a of items) {
      for (const b of items) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
        if (a.id < b.id && !apart) found.push(`${a.id}/${b.id}`)
      }
    }
  }
  return found
}

describe('the style of a tile', () => {
  it('offers what the device may be, and stores the chosen one at Done with the rest as it was read', async () => {
    const hub = await arrange()
    const sheet = await sheetOf('widlamp1', 'Style')
    const offered = within(sheet)
      .getAllByRole('button', { pressed: false })
      .map((one) => one.textContent)
    expect(offered).toContain('Control')
    // The card of a device is read by administrators only, and a lamp has no picture and no remote.
    expect(offered).not.toContain('Complete')
    expect(offered).not.toContain('Image')
    expect(offered).not.toContain('Remote')
    // Every offered style is drawn at once, as a tile of this lamp, and the one it has is the chosen one.
    const looks = within(sheet).getAllByTestId(/^style-look-/)
    expect(looks.map((one) => one.getAttribute('data-testid'))).toEqual([
      'style-look-now',
      'style-look-simple',
      'style-look-control',
    ])
    expect(within(sheet).getAllByTestId('tile-preview')).toHaveLength(3)
    for (const preview of within(sheet).getAllByTestId('tile-preview')) {
      expect(within(preview).getByText('Sofa')).toBeTruthy()
    }
    // A tap on a drawn tile chooses its style, as its name under them does.
    fireEvent.click(within(sheet).getByTestId('style-look-control'))
    expect(within(sheet).getByTestId('style-look-control').getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(within(sheet).getByRole('button', { name: 'Control', pressed: true })).toBeTruthy()
    pressPreviews(sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(dialog()).toBeNull()
    expect(host.attempts).toEqual([])
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const sent = hub.updates[0]?.content
    expect(withoutPlaces(sent)).toEqual(
      withoutPlaces(
        richWith('widlamp1', (widget) => Object.assign(widget, { look: { style: 'control' } })),
      ),
    )
    expect(overlaps(sent)).toEqual([])
  })

  it('draws Complete as the whole card of the device, and a press in it asks nothing of the device', async () => {
    await arrange()
    act(() => change({ admin: true }))
    host.answers.set('deviceTiles.getDetail', () => ({
      unchanged: false,
      revision: 'r',
      detail: { ...lampDetail(1), tile: lampOff(1, 'Sofa') },
    }))
    const sheet = await sheetOf('widlamp1', 'Style')
    const card = within(sheet).getByTestId('style-look-full').parentElement
    if (!card) throw new Error('no drawing of Complete')
    // The readings of the card, not a one-row tile in a high box.
    await within(card).findByText('Energy today')
    expect(within(card).getByRole('button', { name: /^Turn o(n|ff): Sofa/ })).toBeTruthy()
    pressPreviews(sheet)
    expect(commands()).toEqual([])
  })

  it('is not offered for a widget that has no styles', async () => {
    await arrange()
    fireEvent.click(screen.getByTestId('arrange-widlater'))
    const bar = await screen.findByTestId('selection-bar')
    expect(within(bar).queryByRole('button', { name: 'Style' })).toBeNull()
  })

  it('changes nothing when the sheet is closed, or left as it was', async () => {
    const hub = await arrange()
    const sheet = await sheetOf('widlamp1', 'Style')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Control', pressed: false }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    fireEvent.click(
      within(await sheetOf('widlock1', 'Style')).getByRole('button', { name: 'Done' }),
    )
    done()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
  })

  it('brings the nearest size the style has, over no other tile', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    const sheet = await sheetOf('widlamp1', 'Style')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Complete', pressed: false }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const sent = hub.updates[0]?.content
    expect(phonePlaces(sent).widlamp1).not.toMatch(/ 2x1$/)
    expect(overlaps(sent)).toEqual([])
    expect(withoutPlaces(sent)).toEqual(
      withoutPlaces(
        richWith('widlamp1', (widget) => Object.assign(widget, { look: { style: 'full' } })),
      ),
    )
  })
})

describe('the name of a tile', () => {
  const type = (sheet: HTMLElement, name: string): void => {
    fireEvent.change(within(sheet).getByLabelText('Name on this dashboard'), {
      target: { value: name },
    })
  }

  it('is for this dashboard by default: kept in the draft, and the device is asked nothing', async () => {
    const hub = await arrange()
    const sheet = await sheetOf('widlamp1', 'Name')
    // No sheet: the field stands on the page, in the place of the tiles, and the bar is away.
    expect(dialog()).toBeNull()
    expect(screen.queryByTestId('arrange')).toBeNull()
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    // Who does not administer the hub is not offered the rename of the device.
    expect(within(sheet).queryByRole('switch')).toBeNull()
    expect(sheet.textContent).toContain('On the hub: Sofa')
    // The tile's own icon stands beside the field, under the title of its section; no button of its own.
    expect(sheet.querySelector('[role="header"]')?.textContent).toBe('Living room')
    expect(sheet.querySelector('[data-icon]')).not.toBeNull()
    expect(within(sheet).queryAllByRole('button')).toEqual([])
    type(sheet, '  Reading light ')
    pressPreviews(sheet)
    // The header's Done ends the naming: the name is in the draft, and the hub holds nothing yet.
    done()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    expect(hub.updates).toEqual([])
    expect(host.attempts).toEqual([])
    await waitFor(() =>
      expect(
        within(screen.getByTestId('arrange-widlamp1')).getByText('Reading light'),
      ).toBeTruthy(),
    )
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(hub.updates[0]?.content).toEqual(
      richWith('widlamp1', (widget) =>
        Object.assign(widget, { config: { title: 'Reading light' } }),
      ),
    )
  })

  it('takes the own name off, with the other settings kept, when it is emptied', async () => {
    const hub = await arrange()
    const sheet = await sheetOf('widlock1', 'Name')
    type(sheet, '')
    done()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(hub.updates[0]?.content).toEqual(
      richWith('widlock1', (widget) => Object.assign(widget, { config: { keptSetting: [1, 2] } })),
    )
  })

  it('drops only the typed name at Discard, with what was arranged before kept', async () => {
    const hub = await arrange()
    fireEvent.click(screen.getByTestId('arrange-widscen1'))
    fireEvent.click(
      within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Remove' }),
    )
    const sheet = await sheetOf('widlamp1', 'Name')
    type(sheet, 'Reading light')
    discard()
    // Nothing is asked and the arranging goes on: only the name was given up.
    await waitFor(() => expect(screen.getByTestId('arrange')).toBeTruthy())
    expect(screen.queryByTestId('name-in-place')).toBeNull()
    expect(dialog()).toBeNull()
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const sent = JSON.stringify(hub.updates[0]?.content)
    expect(sent).not.toContain('widscen1')
    expect(sent).not.toContain('Reading light')
    expect(host.attempts.filter((path) => path !== 'dashboards.update')).toEqual([])
  })

  it('renames the device only when asked to change everywhere, at once and outside the draft', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    const renames: unknown[] = []
    host.commands.set('deviceManager.setName', (input) => {
      renames.push(input)
      return { success: true }
    })
    const sheet = await sheetOf('widlamp1', 'Name')
    type(sheet, 'Corner lamp')
    expect(within(sheet).getByRole('switch')).toHaveProperty('checked', false)
    // The button that writes to the hub is there only once the person asked to change everywhere.
    expect(within(sheet).queryByRole('button', { name: 'Rename the device' })).toBeNull()
    fireEvent.click(within(sheet).getByRole('switch'))
    expect(sheet.textContent).toContain('renamed on the hub right away')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Rename the device' }))
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    expect(dialog()).toBeNull()
    expect(renames).toEqual([{ deviceId: 1, name: 'Corner lamp' }])
    expect(host.notices).toEqual(['The device is now called Corner lamp'])
    // Nothing of it is in the draft: leaving asks nothing and saves nothing.
    done()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
  })

  it('says that the hub refused the rename, and keeps the sheet and the draft as they were', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    host.commands.set('deviceManager.setName', () => {
      throw commandError('refused', 'FORBIDDEN')
    })
    const sheet = await sheetOf('widlamp1', 'Name')
    type(sheet, 'Corner lamp')
    fireEvent.click(within(sheet).getByRole('switch'))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Rename the device' }))
    expect((await within(sheet).findByTestId('rename-problem')).textContent).toContain(
      'The hub refused',
    )
    expect(screen.getByTestId('name-in-place')).toBe(sheet)
    expect(host.notices).toEqual([])
    discard()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    done()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
  })

  it('tells a rename that ended after the person left the field, and still takes the own name off the tile', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    let answer: (value: { success: boolean }) => void = () => {}
    host.commands.set(
      'deviceManager.setName',
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    // This tile has a name of its own, which would hide the device's new one.
    const field = await sheetOf('widlock1', 'Name')
    type(field, 'Side gate')
    fireEvent.click(within(field).getByRole('switch'))
    fireEvent.click(within(field).getByRole('button', { name: 'Rename the device' }))
    // Leaving the field meanwhile gives up nothing of the dashboard: the arranging goes on.
    discard()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    expect(screen.getByTestId('arrange')).toBeTruthy()
    await act(async () => answer({ success: true }))
    await waitFor(() => expect(host.notices).toEqual(['The device is now called Side gate']))
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(hub.updates[0]?.content).toEqual(
      richWith('widlock1', (widget) => Object.assign(widget, { config: { keptSetting: [1, 2] } })),
    )
  })

  it('leaves the own name where it is when the rename did not happen after the person left', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    let refuse: (reason: unknown) => void = () => {}
    host.commands.set(
      'deviceManager.setName',
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject
        }),
    )
    const field = await sheetOf('widlock1', 'Name')
    type(field, 'Side gate')
    fireEvent.click(within(field).getByRole('switch'))
    fireEvent.click(within(field).getByRole('button', { name: 'Rename the device' }))
    discard()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    await act(async () => refuse(commandError('refused', 'FORBIDDEN')))
    done()
    await waitFor(() => expect(screen.queryByTestId('arrange')).toBeNull())
    expect(hub.updates).toEqual([])
  })
})

describe('when a tile is shown', () => {
  it('stores the chosen window at Done as the web condition, with the rest of the tile as it was read', async () => {
    const hub = await arrange()
    act(() => change({ admin: true }))
    const sheet = await sheetOf('widlock1', 'When')
    expect(within(sheet).getByRole('button', { name: 'Always', pressed: true })).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'At night' }))
    expect(sheet.textContent).toContain('from sunset to sunrise')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(hub.updates).toEqual([])
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    expect(hub.updates[0]?.content).toEqual(
      richWith('widlock1', (widget) =>
        Object.assign(widget, {
          visible: { when: { kind: 'all', children: [{ kind: 'time-is', preset: 'night' }] } },
        }),
      ),
    )
    expect(commands()).toEqual([])
  })

  it('says a condition it cannot express is there, and keeps it and what came with it unchanged', async () => {
    const made = {
      visibleOfLater: { kept: true },
      screens: ['phone'],
      when: { kind: 'all', children: [{ kind: 'time-is', preset: 'night', days: ['mon'] }] },
    }
    const content = structuredClone(RICH)
    const held = content.pages[0]?.sections[0]?.widgets.find((one) => one.id === 'widlock1')
    Object.assign(Object(held), { visible: made })
    const hub = await arrange(content)
    act(() => change({ admin: true }))
    const sheet = await sheetOf('widlock1', 'When')
    expect(within(sheet).getByTestId('when-kept').textContent).toContain('made on the web page')
    expect(within(sheet).queryByRole('button', { name: 'Always' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Done' })).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    // Something else is changed, so that the tile is sent: its condition goes back as it came.
    const field = await sheetOf('widlock1', 'Name')
    fireEvent.change(within(field).getByLabelText('Name on this dashboard'), {
      target: { value: 'Gate' },
    })
    done()
    await waitFor(() => expect(screen.queryByTestId('name-in-place')).toBeNull())
    done()
    await waitFor(() => expect(hub.updates).toHaveLength(1))
    const sent = Object(hub.updates[0]?.content).pages[0].sections[0].widgets
    expect(sent.find((one: { id: string }) => one.id === 'widlock1').visible).toEqual(made)
  })

  it('lets only an administrator change it, as the web does', async () => {
    await arrange()
    const sheet = await sheetOf('widlock1', 'When')
    expect(within(sheet).getByTestId('when-kept').textContent).toContain('Only an administrator')
    expect(within(sheet).queryByRole('button', { name: 'At night' })).toBeNull()
  })
})
