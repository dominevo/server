/**
 * What a page has beside its sections (planning#1697): the quick chips in one line, the background
 * it chose, and the second value of a tile of one cell. What this version does not know is not drawn.
 */
import type { DeviceTile } from '@dominevo/types'
import type * as UiLibraryModule from '@dominevo/ui-library'
import type { DashboardContent, DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { at, pos, widget } from '../../__fixtures__/documents'
import { personClient } from '../../__fixtures__/person-client'
import { lampOff, lockLocked, reading, text, tile } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { GridSize } from '../../model/layout'
import { tilesFrom } from './room-host'
import { openAt } from './view-host'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  run: vi.fn(),
  readValues: vi.fn(),
  getDetail: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof UiLibraryModule>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const openWindow = (id: number, name = 'Window'): DeviceTile =>
  tile(id, {
    name,
    kind: 'sensor-binary',
    role: 'contact',
    state: 'open',
    stateText: text('Open'),
    icon: 'door-open',
  })
const plugOn = (id: number): DeviceTile =>
  tile(id, { name: 'Plug', state: 'on', tone: 'primary', lit: true, stateText: text('On') })

let tiles: readonly DeviceTile[] = []

interface Shown {
  readonly page?: Partial<DashboardPage>
  readonly widgets?: readonly DashboardWidget[]
  readonly cells?: GridSize
}

async function openPage({ page = {}, widgets = [], cells = { w: 1, h: 1 } }: Shown): Promise<void> {
  const shown = widgets.length > 0 ? widgets : [widget('tilelamp', 'device-tile', [1])]
  const places = shown.map(({ id }, i) => at(id, 0, i * cells.h, cells.w, cells.h))
  const content: DashboardContent = {
    title: 'Our home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [{ id: 'section1', title: 'One', widgets: [...shown] }],
        layouts: { desktop: { sections: [pos('section1', 0, 0, 12, ...places)] } },
        ...page,
      },
    ],
  }
  const port = createFakePort({
    caller: 'alice',
    people: [{ id: 'alice', admin: true }, { id: 'bob' }],
  })
  const made = await port.create(content)
  if (made.status !== 'saved') throw new Error(made.code)
  await port.share({ id: 'dash1', userId: 'bob', level: 'view' })
  openAt('/dashboard/dash1', port.as('bob'))
  await screen.findByRole('heading', { name: 'One' })
}

const chip = (deviceId: number, over: object = {}) => ({
  id: `chipchip${String(deviceId).padStart(3, '0')}`,
  source: 'device',
  devices: [deviceId],
  ...over,
})
const chipOf = (deviceId: number): Promise<HTMLElement> =>
  screen.findByTestId(`chip-chipchip${String(deviceId).padStart(3, '0')}`)
const part = (one: HTMLElement, name: string): string | undefined =>
  one.querySelector(`[data-part="${name}"]`)?.textContent ?? undefined

beforeEach(() => {
  tiles = [
    lampOff(1, 'Sofa'),
    lockLocked(2),
    openWindow(3),
    plugOn(4),
    reading(5, 'power', 'Meter', '84 W'),
  ]
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  hub.readValues.mockReset()
  hub.getDetail.mockReset().mockReturnValue(new Promise(() => undefined))
  hub.client.current = personClient({
    'deviceTiles.getTiles': tilesFrom(() => tiles),
    'deviceTiles.run': hub.run,
    'deviceTiles.readValues': hub.readValues,
    'deviceTiles.getDetail': hub.getDetail,
  }).client
})
afterEach(cleanup)

describe('the quick chips of a page', () => {
  it('take no room on a page without any', async () => {
    await openPage({})
    expect(screen.queryByTestId('chip-strip')).toBeNull()
  })

  it('stand in the order stored, a name only where shown, none for what is unknown or gone', async () => {
    await openPage({
      page: {
        chips: [
          chip(3),
          chip(1, { name: 'hidden' }),
          chip(9),
          { ...chip(2), id: 'chipnewer001', source: 'from-a-newer-hub' },
        ],
      },
    })
    const strip = await screen.findByTestId('chip-strip')
    const window = await chipOf(3)
    expect([part(window, 'name'), part(window, 'value')]).toEqual(['Window', 'Open'])
    const lamp = await chipOf(1)
    expect([part(lamp, 'name'), part(lamp, 'value')]).toEqual([undefined, 'Off'])
    await waitFor(() =>
      expect(
        [...strip.querySelectorAll('[data-testid^="chip-chip"]')].map((one) =>
          one.getAttribute('data-testid'),
        ),
      ).toEqual(['chip-chipchip003', 'chip-chipchip001']),
    )
  })

  it('fill whole what asks to be seen: a window left open', async () => {
    await openPage({ page: { chips: [chip(3), chip(1)] } })
    expect((await chipOf(3)).getAttribute('data-alert')).toBe('warning')
    expect((await chipOf(1)).getAttribute('data-alert')).toBeNull()
  })

  it('run the main command where that was chosen, and say what a press does', async () => {
    await openPage({ page: { chips: [chip(1, { tap: 'action' })] } })
    const lamp = await chipOf(1)
    expect(lamp.getAttribute('aria-label')).toBe('Sofa, Off, Turn on')
    fireEvent.click(lamp)
    await waitFor(() => expect(hub.run).toHaveBeenCalledTimes(1))
    expect(hub.getDetail).not.toHaveBeenCalled()
  })

  it('ask before a lock is opened', async () => {
    await openPage({ page: { chips: [chip(2, { tap: 'action' })] } })
    fireEvent.click(await chipOf(2))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('open the details otherwise, also for a tap this version does not know', async () => {
    await openPage({ page: { chips: [chip(1, { tap: 'something-newer' })] } })
    const lamp = await chipOf(1)
    expect(lamp.getAttribute('aria-label')).toBe('Sofa, Off, opens the details')
    fireEvent.click(lamp)
    await waitFor(() => expect(hub.getDetail).toHaveBeenCalled())
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('read every battery in one call, only for chips of one device', async () => {
    const levels: Readonly<Record<number, number>> = { 3: 12, 1: 80 }
    hub.readValues.mockImplementation(
      async (input: { items: readonly { readonly deviceId: number }[] }) => ({
        items: input.items.map(({ deviceId }) => ({
          value: levels[deviceId] ?? null,
          quantity: null,
          display: null,
        })),
      }),
    )
    await openPage({
      page: {
        chips: [
          chip(3, { show: 'battery' }),
          chip(1, { show: 'battery' }),
          { id: 'chippeople01', source: 'people', devices: [7, 8], show: 'battery' },
        ],
      },
    })
    const low = await chipOf(3)
    expect(part(low, 'value')).toBe('12%')
    expect(low.getAttribute('data-alert')).toBe('warning')
    expect(part(await chipOf(1), 'value')).toBe('80%')
    expect(hub.readValues).toHaveBeenCalledTimes(1)
    expect(hub.readValues.mock.calls[0]?.[0]).toEqual({
      items: [1, 3].map((deviceId) => ({ deviceId, cap: 'battery', path: 'level' })),
    })
  })

  it('draw no battery chip where the hub cannot say', async () => {
    hub.readValues.mockRejectedValue(new Error('no answer'))
    await openPage({ page: { chips: [chip(3, { show: 'battery' }), chip(1)] } })
    await chipOf(1)
    await waitFor(() => expect(hub.readValues).toHaveBeenCalled())
    expect(screen.queryByTestId('chip-chipchip003')).toBeNull()
  })
})

describe('the background of a page', () => {
  it('is the preset it names', async () => {
    await openPage({ page: { background: 'dusk' } })
    expect(screen.getByTestId('page-background').getAttribute('data-preset')).toBe('dusk')
  })

  it('is the plain page without one, and for a name this version does not know', async () => {
    await openPage({ page: { background: 'aurora-of-a-newer-hub' } })
    expect(screen.queryByTestId('page-background')).toBeNull()
  })
})

describe('the second value of a tile of one cell', () => {
  const plug = (second?: unknown): DashboardWidget => ({
    ...widget('tileplug', 'device-tile', [4]),
    ...(second === undefined ? {} : { second }),
  })

  it('stands beside the state, read from the second device', async () => {
    await openPage({ widgets: [plug({ device: 5 })] })
    const line = await screen.findByTestId('reading-line')
    expect(within(line).getByText('84 W')).toBeTruthy()
    expect(line.textContent).toBe('On 84 W')
  })

  it('is not drawn in a wider tile, nor from a device that does not answer', async () => {
    await openPage({ widgets: [plug({ device: 5 })], cells: { w: 2, h: 1 } })
    await screen.findByText('Plug')
    expect(screen.queryByTestId('reading-line')).toBeNull()
    cleanup()
    tiles = [plugOn(4), { ...reading(5, 'power', 'Meter', '84 W'), state: 'offline' }]
    await openPage({ widgets: [plug({ device: 5 })] })
    await screen.findByText('On')
    expect(screen.queryByTestId('reading-line')).toBeNull()
  })

  it('is not read from a field this version cannot read', async () => {
    await openPage({ widgets: [plug({ device: 'five' })] })
    await screen.findByText('On')
    expect(screen.queryByTestId('reading-line')).toBeNull()
  })
})
