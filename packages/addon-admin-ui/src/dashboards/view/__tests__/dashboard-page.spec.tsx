/** The page in view mode: what it shows with and without dashboards, and what its widgets do. */

import type { AutomationWhen, DeviceTile } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import type { WidgetRegistry } from '@dominevo/ui-library'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addonWidget, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOff, lampOn, lockLocked, lockUnknown, offline, tile } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort, DashboardVerdict } from '../../data/port'
import { DASHBOARDS_NOT_READY } from '../../data/read-errors'
import { VIEWER_EMBED_FLAG } from '../../../lib/viewer-embed'
import { openAt } from './view-host'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted(() => ({
  getTiles: vi.fn(),
  resolve: vi.fn(),
  run: vi.fn(),
  runControl: vi.fn(),
}))
const addons = vi.hoisted(() => ({ registry: null as WidgetRegistry | null }))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getTiles: { query: hub.getTiles },
      resolveWidgets: { query: hub.resolve },
      run: { mutate: hub.run },
      runControl: { mutate: hub.runControl },
    },
  }),
  useLiveEvent: () => undefined,
  useOptionalWidgetRegistry: () => addons.registry,
  WidgetSlot: () => <p>Drawn by the addon</p>,
}))

const COLUMNS = 12
const WIDE = 3

/** One section holding `widgets`, three cells each. */
const pageOf = (widgets: readonly DashboardWidget[]): DashboardContent => ({
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [{ id: 'kitchen1', title: 'Kitchen', widgets: [...widgets] }],
      layouts: {
        desktop: {
          sections: [
            pos(
              'kitchen1',
              0,
              0,
              COLUMNS,
              ...widgets.map(({ id }, i) =>
                at(id, (i * WIDE) % COLUMNS, Math.floor((i * WIDE) / COLUMNS), WIDE, 1),
              ),
            ),
          ],
        },
      },
    },
  ],
})

const EMPTY_PAGE: DashboardContent['pages'][number] = {
  id: 'pagehome',
  title: 'Home',
  sections: [],
  layouts: { desktop: { sections: [] } },
}

const tileWidget = (deviceId: number): DashboardWidget =>
  widget(`tile0${deviceId}`, 'device-tile', [deviceId])

const newPort = (): DashboardsPort =>
  createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })

function answerTiles(tiles: readonly DeviceTile[]): void {
  const byId = new Map(tiles.map((one) => [one.authority, one] as const))
  hub.getTiles.mockImplementation(async ({ deviceIds }: { deviceIds: readonly number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) => byId.get(id) ?? null),
  }))
}

async function openWith(widgets: readonly DashboardWidget[], tiles: readonly DeviceTile[]) {
  answerTiles(tiles)
  const port = newPort()
  const made = await port.create(pageOf(widgets))
  if (made.status !== 'saved') throw new Error(made.code)
  openAt('/dashboard/dash1', port)
  await screen.findByText('Kitchen')
}

/** The cell that shows `name`. */
async function cell(name: string): Promise<HTMLElement> {
  const found = (await screen.findByText(name)).closest<HTMLElement>('[data-look]')
  if (!found) throw new Error(`${name} is not in a tile`)
  return found
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  hub.getTiles.mockReset()
  addons.registry = null
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('without a dashboard to show', () => {
  it('offers a new one when there is none, and opens the one it makes', async () => {
    openAt('/dashboard', newPort())
    fireEvent.click(await screen.findByRole('button', { name: 'New dashboard' }))
    const dialog = await screen.findByRole('dialog')
    settlePrompt()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Cottage' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('heading', { name: 'Cottage' })).toBeTruthy()
    expect(screen.getByTestId('address').textContent).toBe('/dashboard/dash1')
    expect(screen.getByText('This page is empty')).toBeTruthy()
    // A step back leaves the app: the page it was made from would only open it again.
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }))
    expect(screen.getByTestId('address').textContent).toBe('/dashboard/dash1')
  })

  it('leads from an empty page to the editor', async () => {
    const port = newPort()
    await port.create({ ...pageOf([]), pages: [{ ...EMPTY_PAGE }] })
    openAt('/dashboard/dash1', port)
    const empty = (await screen.findByText('This page is empty')).parentElement?.parentElement
    if (!empty) throw new Error('no empty state')
    fireEvent.click(within(empty).getByRole('button', { name: 'Edit the dashboard' }))
    expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it('does not say there is none when the list could not be read', async () => {
    const list = vi.fn(() => Promise.reject(new Error('down')))
    openAt('/dashboard', { ...newPort(), list })
    expect(await screen.findByText('The dashboards could not be read')).toBeTruthy()
    expect(screen.queryByText('No dashboards yet')).toBeNull()
    expect(list).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('asks a hub that is not ready a few times, then says so and stops', async () => {
    vi.useFakeTimers()
    try {
      const notReady = Object.assign(new Error('x'), {
        data: { i18n: { code: DASHBOARDS_NOT_READY } },
      })
      const list = vi.fn(() => Promise.reject(notReady))
      openAt('/dashboard', { ...newPort(), list })
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(list).toHaveBeenCalledTimes(4)
      expect(screen.getByText('The dashboards are not ready yet')).toBeTruthy()
      expect(screen.queryByText('No dashboards yet')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says a dashboard is not available when the hub does not find it', async () => {
    openAt('/dashboard/dash9', newPort())
    expect(await screen.findByText('This dashboard is not available')).toBeTruthy()
  })
})

it('a page of automatic lists says when they are old, and shows the hidden one again', async () => {
  const doors = { rule: { kind: 'contact', test: 'active' }, sort: 'name', limit: 10 }
  const lists = [
    widget('says0001', 'auto-list', [], { ...doors, title: 'Doors', empty: 'say' }),
    widget('hides001', 'auto-list', [], { ...doors, title: 'Open doors', empty: 'hide' }),
  ]
  const nothing = { kind: 'list', rows: [], unit: '', decimals: null, matched: 0, checked: 3 }
  hub.resolve.mockReset().mockResolvedValueOnce({
    unchanged: false,
    revision: 'r1',
    watch: [],
    widgets: lists.map(({ id }) => ({ ...nothing, widgetId: id, unread: 0 })),
  })
  hub.resolve.mockRejectedValue(new Error('timeout'))
  await openWith(lists, [])
  expect(await screen.findByText('All closed')).toBeTruthy()
  expect(screen.queryByText('Open doors')).toBeNull()
  expect(screen.queryByText(/May be out of date/)).toBeNull()

  // The person comes back to the page: it is read again, in vain.
  fireEvent(window, new Event('visibilitychange'))
  expect(await screen.findByText('Open doors')).toBeTruthy()
  expect(screen.getAllByText('All closed · May be out of date')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(hub.resolve).toHaveBeenCalledTimes(3))
  expect(hub.getTiles).not.toHaveBeenCalled()
})

describe('the widgets of a page', () => {
  it('are read in one call for 40 tiles', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => 101 + i)
    await openWith(
      ids.map(tileWidget),
      ids.map((id) => lampOff(id, `Lamp ${id}`)),
    )
    await screen.findByText('Lamp 140')
    expect(hub.getTiles).toHaveBeenCalledTimes(1)
  })

  it('do not draw an unknown state as off or locked', async () => {
    await openWith([tileWidget(101)], [lockUnknown(101)])
    const lock = await cell('Front door')
    expect(lock.dataset.look).toBe('unknown')
    expect(within(lock).getByText('State unknown')).toBeTruthy()
    // The icon of the tile, the first one, is not the lock.
    expect(lock.querySelector('svg')?.getAttribute('class')).not.toMatch(/lucide-lock/)
    const both = within(lock).getAllByRole('button')
    expect(both.map((one) => one.getAttribute('aria-label'))).toEqual(['Lock', 'Unlock'])
    expect(both.every((one) => !one.hasAttribute('aria-pressed'))).toBe(true)
  })

  it('run the main action with the authority of the tile', async () => {
    // Widget 101 shows a device that stands for it, reached through 205.
    const standIn = {
      ...lampOn(101),
      authority: 205,
      ref: { kind: 'device', deviceId: 300 },
    } as const
    hub.getTiles.mockResolvedValue({ unchanged: false, revision: 'r1', tiles: [standIn] })
    const port = newPort()
    await port.create(pageOf([tileWidget(101)]))
    openAt('/dashboard/dash1', port)
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(hub.run).toHaveBeenCalledTimes(1))
    expect(hub.run).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 205, action: 'turnOff', ref: standIn.ref }),
      { signal: expect.any(AbortSignal) },
    )
  })

  it('ask before they unlock', async () => {
    await openWith([tileWidget(101)], [lockLocked(101)])
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock' }))
    const dialog = await screen.findByRole('dialog')
    settlePrompt()
    expect(within(dialog).getByText('Unlock Front door?')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }))
    await waitFor(() => expect(hub.run).toHaveBeenCalledTimes(1))
  })

  it('say why a command did not run', async () => {
    hub.run.mockResolvedValue({ status: 'refused', reason: 'no-access' })
    await openWith([tileWidget(101)], [lampOn(101)])
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    expect(await screen.findByText('You cannot do this')).toBeTruthy()
  })

  it('send the last number of a stepper pressed twice', async () => {
    await openWith([tileWidget(101)], [lampOn(101)])
    const more = await screen.findByRole('button', { name: 'More' })
    fireEvent.click(more)
    fireEvent.click(more)
    await waitFor(() => expect(hub.run).toHaveBeenCalled())
    expect(hub.run).toHaveBeenCalledTimes(1)
    expect(hub.run.mock.calls[0]?.[0]).toMatchObject({ action: 'setLevel', value: 80 })
  })

  it('keep the place of a device that is not there, or not reachable', async () => {
    await openWith([tileWidget(101), tileWidget(102)], [offline(102)])
    const gone = await cell('Device')
    expect(within(gone).getByText('Not available')).toBeTruthy()
    const away = await cell('Fan')
    expect(within(away).getByText('Not reachable')).toBeTruthy()
    expect(within(away).queryByRole('button')).toBeNull()
  })

  it('leave the others standing when one throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = tile(101, { name: 'Broken' })
    Object.defineProperty(broken, 'stateText', {
      get: () => {
        throw new Error('bad tile')
      },
    })
    await openWith([tileWidget(101), tileWidget(102)], [broken, lampOn(102)])
    expect(await screen.findByText('Something went wrong here')).toBeTruthy()
    expect(await cell('Lamp')).toBeTruthy()
  })

  it('of a newer hub ask for an update, and their devices are not asked for', async () => {
    await openWith([widget('newer001', 'floor-plan', [101]), tileWidget(102)], [lampOn(102)])
    expect(screen.getByText('Needs an update to be shown')).toBeTruthy()
    await cell('Lamp')
    expect(hub.getTiles.mock.calls[0]?.[0].deviceIds).toEqual([102])
  })
})

describe('the list', () => {
  it('opens from the title and changes dashboard', async () => {
    const port = newPort()
    await port.create({ ...pageOf([]), title: 'Our home' })
    await port.create({ ...pageOf([]), title: 'Seaside' })
    openAt('/dashboard', port)
    fireEvent.click(await screen.findByRole('button', { name: 'Our home' }))
    const list = await screen.findByRole('dialog')
    settlePrompt()
    expect(
      within(list)
        .getByRole('button', { name: /^Our home/ })
        .getAttribute('aria-current'),
    ).toBe('page')
    fireEvent.click(within(list).getByRole('button', { name: /^Seaside/ }))
    expect(await screen.findByRole('heading', { name: 'Seaside' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('widgets of addons', () => {
  it('are drawn only on the devices the hub shows this person', async () => {
    addons.registry = registryOf([listed()])
    await openWith([addonWidget('clock001', [101]), addonWidget('clock002', [102])], [lampOn(101)])
    expect(await screen.findByText('Not available')).toBeTruthy()
    expect(screen.getAllByText('Drawn by the addon')).toHaveLength(1)
    expect(hub.getTiles.mock.calls[0]?.[0].deviceIds).toEqual([101, 102])
  })

  it('are looked for again while the hub does not list them', async () => {
    const reload = vi.fn()
    const every = vi.spyOn(globalThis, 'setInterval')
    addons.registry = { ...registryOf([], 'failed'), reload }
    await openWith([addonWidget('clock001')], [])
    const run = every.mock.calls.filter(([, ms]) => ms === 30_000).map(([tick]) => tick)
    for (const tick of run) if (typeof tick === 'function') tick()
    expect(reload).toHaveBeenCalled()
  })
})

describe('what a rule hides', () => {
  const ruled = (deviceId: number, visible: DashboardWidget['visible']): DashboardWidget => ({
    ...tileWidget(deviceId),
    visible,
  })
  const when: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }
  const TILES = [lampOn(101, 'Lamp'), lampOn(102, 'Fan'), lampOn(103, 'Door')]

  async function openJudged(judge: () => DashboardVerdict, widgets: readonly DashboardWidget[]) {
    answerTiles(TILES)
    const people = [{ id: 'alice', admin: true }]
    const port = createFakePort({ caller: 'alice', people, judge })
    await port.create(pageOf(widgets))
    openAt('/dashboard/dash1', port)
  }

  it('is not drawn: another screen, other people, a condition that is not true', async () => {
    await openJudged(
      () => 'hidden',
      [
        ruled(101, { screens: ['phone'] }),
        ruled(102, { when }),
        ruled(103, { people: { mode: 'except', userIds: ['bob'] } }),
      ],
    )
    expect(await screen.findByText('Door')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Fan')).toBeNull())
    expect(screen.queryByText('Lamp')).toBeNull()
  })

  it('still counts in what is said of its room', async () => {
    const rules = [ruled(101, { screens: ['phone'] }), tileWidget(102)]
    await openJudged(() => 'shown', rules)
    expect((await screen.findByTitle('Lights on')).textContent).toMatch(/2$/)
    expect(screen.queryByText('Lamp')).toBeNull()
  })

  it('is drawn when the hub cannot tell', async () => {
    await openJudged(() => 'unknown', [ruled(101, { when })])
    expect(await screen.findByText('Lamp')).toBeTruthy()
  })

  it('takes its section with it, and a page with nothing left says so', async () => {
    await openJudged(() => 'hidden', [ruled(101, { when })])
    expect(await screen.findByText('Nothing to show now')).toBeTruthy()
    expect(screen.queryByText('Kitchen')).toBeNull()
  })
})

describe('the way back on a phone', () => {
  const PHONE = 390
  const back = (): HTMLElement | null => screen.queryByRole('button', { name: 'Back' })
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, PHONE, 94),
    )
  })
  afterEach(() => void Reflect.deleteProperty(window, VIEWER_EMBED_FLAG))

  it('is on the page when it has the whole window', async () => {
    await openWith([tileWidget(101)], [])
    expect(back()).toBeTruthy()
  })

  it('is the one of the viewer inside the app', async () => {
    Reflect.set(window, VIEWER_EMBED_FLAG, true)
    await openWith([tileWidget(101)], [])
    expect(back()).toBeNull()
  })
})
