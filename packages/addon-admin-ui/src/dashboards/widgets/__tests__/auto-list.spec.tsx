/** An automatic list as it is drawn: what it found, what it could not read, and its commands. */
import type { DeviceTile, ResolvedWidget } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider, DeviceQuickDetailProvider } from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { lampOff, lampOn, offline } from '../../__fixtures__/tiles'
import { type AutoRead, type AutoWidgets, AutoWidgetsContext } from '../../data/auto-widgets'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { type WidgetTaps, WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { run: { mutate: hub.run } } }),
}))

type ListAnswer = Extract<ResolvedWidget, { kind: 'list' }>
const found = (deviceIds: readonly number[], over: Partial<ListAnswer> = {}): ListAnswer => ({
  kind: 'list',
  widgetId: 'list0001',
  rows: deviceIds.map((deviceId) => ({ deviceId, room: 'Hall', value: null })),
  unit: '',
  decimals: null,
  matched: deviceIds.length,
  checked: 11,
  unread: 0,
  ...over,
})
const LIGHTS = { kind: 'light', test: 'active' }
const list = (rule: unknown = LIGHTS): DashboardWidget =>
  widget('list0001', 'auto-list', [], { rule })

const pressed = vi.fn()
const openDevice = vi.fn()

interface Drawn {
  readonly read: AutoRead
  readonly one?: DashboardWidget
  readonly tileOf?: (id: number) => DeviceTile
  readonly isPressed?: boolean
  readonly stale?: boolean
  /** On a dashboard page; without it the list is drawn as in the editor. */
  readonly taps?: WidgetTaps
}

function draw(drawn: Drawn) {
  const { read, one = list(), tileOf = lampOn, isPressed = false, stale = false, taps } = drawn
  const rows = read.status === 'ok' && read.answer.kind === 'list' ? read.answer.rows : []
  const auto: AutoWidgets = {
    readOf: () => read,
    rowsOf: () => rows.map((row) => ({ ...row, pressed: isPressed })),
    isEmpty: () => false,
    pressed,
    reload: vi.fn(),
    stale,
    deviceIds: [],
  }
  const tiles: PageTiles = {
    tileOf: (id) => ({ status: 'ok', tile: tileOf(id) }),
    stale: false,
    connected: true,
    reload: vi.fn(),
    replace: vi.fn(),
    settle: vi.fn(),
  }
  return render(
    <ConfirmDialogProvider>
      <MemoryRouter>
        <AutoWidgetsContext.Provider value={auto}>
          <PageTilesContext.Provider value={tiles}>
            <DeviceQuickDetailProvider open={openDevice}>
              <WidgetTapsContext.Provider value={taps ?? null}>
                <WidgetCell widget={one} size={{ w: 4, h: 4 }} />
              </WidgetTapsContext.Provider>
            </DeviceQuickDetailProvider>
          </PageTilesContext.Provider>
        </AutoWidgetsContext.Provider>
      </MemoryRouter>
    </ConfirmDialogProvider>,
  )
}
const ok = (answer: ListAnswer): AutoRead => ({ status: 'ok', answer })

beforeEach(() => {
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  pressed.mockReset()
  openDevice.mockReset()
})
afterEach(cleanup)

describe('what it says', () => {
  it('names itself after its rule, and lists what it found with the rooms', () => {
    draw({ read: ok(found([101, 102])) })
    expect(screen.getByText('Lights on')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getAllByText('Hall')).toHaveLength(2)
  })

  it('says how many are left out, and how many could not be read', () => {
    draw({ read: ok(found([101], { matched: 4, unread: 2 })) })
    expect(screen.getByText('3 more')).toBeTruthy()
    expect(screen.getByText('2 of 11 cannot be read')).toBeTruthy()
  })

  it('is good news only when everything answered', () => {
    const { unmount } = draw({ read: ok(found([])) })
    expect(screen.getByText('All off')).toBeTruthy()
    expect(screen.getByText('11 checked')).toBeTruthy()
    unmount()
    draw({ read: ok(found([], { unread: 1 })) })
    expect(screen.queryByText('All off')).toBeNull()
    expect(screen.getByText('None found, 1 of 11 cannot be read')).toBeTruthy()
  })

  it('without a device to look at it does not say that all is well', () => {
    draw({ read: ok(found([], { checked: 0 })) })
    expect(screen.queryByText('All off')).toBeNull()
    expect(screen.getByText('You have no device of this kind here')).toBeTruthy()
  })

  it('an older hub, a failed read and a rule of another version are never an empty list', () => {
    draw({ read: { status: 'needs-update' } })
    expect(screen.getByText('The hub needs an update to show this')).toBeTruthy()
    expect(screen.getByText('Lights on')).toBeTruthy()
    cleanup()
    draw({ read: ok(found([])), one: list({ kind: 'weather', test: 'rain' }) })
    expect(screen.getByText('This version cannot read this rule')).toBeTruthy()
    cleanup()
    draw({ read: { status: 'failed' } })
    expect(screen.queryByText('All off')).toBeNull()
  })

  it('writes the number the rule compares, in the unit of the household', () => {
    const rule = { kind: 'battery', test: { operator: 'lt', value: 20 } }
    const rows = [{ deviceId: 101, room: null, value: 14 }]
    draw({ one: list(rule), read: ok(found([], { rows, matched: 1, unit: '%', decimals: 0 })) })
    expect(screen.getByText('Batteries under 20 %')).toBeTruthy()
    expect(screen.getByText('14 %')).toBeTruthy()
    // A low battery is not a reason to switch the lamp off.
    expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull()
  })
})

it('an answer that could not be read again is not good news any more', () => {
  draw({ read: ok(found([])), stale: true })
  expect(screen.getByText('All off · May be out of date')).toBeTruthy()
  expect(screen.queryByText('11 checked')).toBeNull()
  expect(document.querySelector('.lucide-circle-check')).toBeNull()
  cleanup()
  // Short enough for the one line such a card has.
  draw({ read: ok(found([], { checked: 3, unread: 1 })), stale: true })
  expect(screen.getByText('1 of 3 cannot be read · May be out of date')).toBeTruthy()
  cleanup()
  draw({ read: ok(found([101])), stale: true })
  expect(screen.getByText('May be out of date')).toBeTruthy()
})

it('a list of numbers has no command, with or without the number', () => {
  const numbers = (value: number | null) =>
    draw({
      one: list({ kind: 'battery', test: 'any' }),
      read: ok(found([], { rows: [{ deviceId: 101, room: null, value }], matched: 1 })),
    })
  numbers(null)
  expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull()
  cleanup()
  numbers(80)
  expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull()
})

it('a device that has a colour and is not lit is a ring in it, not a grey icon (planning#1639)', () => {
  const waits = (id: number): DeviceTile => ({ ...lampOff(id), tone: 'heat', lit: false })
  const { container, unmount } = draw({ read: ok(found([101])), tileOf: waits })
  expect(container.querySelector('.ring-heat.text-heat')).not.toBeNull()
  expect(container.querySelector('.bg-heat-fill')).toBeNull()
  unmount()
  const works = draw({
    read: ok(found([101])),
    tileOf: (id) => ({ ...waits(id), lit: true }),
  }).container
  expect(works.querySelector('.bg-heat-fill')).not.toBeNull()
  expect(works.querySelector('.ring-heat')).toBeNull()
})

describe('a command', () => {
  const press = () => fireEvent.click(within(screen.getByRole('listitem')).getByRole('button'))

  it('keeps the place of the row from the moment it is sent', async () => {
    draw({ read: ok(found([101])) })
    press()
    expect(pressed).toHaveBeenLastCalledWith('list0001', 101, true)
    await waitFor(() => expect(hub.run.mock.calls[0]?.[0]).toMatchObject({ deviceId: 101 }))
  })

  it('gives the row back when the hub refuses: the light is still on', async () => {
    hub.run.mockResolvedValue({ status: 'refused', reason: 'no-access' })
    draw({ read: ok(found([101])) })
    press()
    await waitFor(() => expect(pressed).toHaveBeenLastCalledWith('list0001', 101, false))
  })

  it('a row that was switched off is said to be off', () => {
    draw({ read: ok(found([101])), tileOf: lampOff, isPressed: true })
    const row = screen.getByRole('listitem')
    expect(row.textContent).toContain(lampOff(101).stateText.text)
    expect(row.className).toContain('opacity-60')
  })

  it('says of a device that went away that it is offline', () => {
    draw({ read: ok(found([101])), tileOf: (id) => offline(id) })
    expect(within(screen.getByRole('listitem')).getByText('Not reachable')).toBeTruthy()
  })
})

describe('a press on a row', () => {
  const taps: WidgetTaps = { pageTitle: () => undefined, openPage: vi.fn(), mayOpenDevice: true }
  const named = (id: number): DeviceTile => lampOn(id, `Lamp ${id}`)
  const cards = () => screen.queryAllByRole('button', { name: /^Open the card/ })

  it('opens the card of its own device, also from the keyboard', () => {
    draw({ read: ok(found([101, 102])), tileOf: named, taps })
    fireEvent.click(screen.getByText('Lamp 102'))
    fireEvent.click(screen.getByRole('button', { name: 'Open the card of Lamp 101' }))
    expect(openDevice.mock.calls).toEqual([[102], [101]])
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('is not the press on its button', async () => {
    draw({ read: ok(found([101])), tileOf: named, taps })
    fireEvent.click(screen.getByRole('button', { name: 'Turn off: Lamp 101' }))
    await waitFor(() => expect(hub.run).toHaveBeenCalledTimes(1))
    expect(openDevice).not.toHaveBeenCalled()
  })

  it('opens nothing in the editor, for who may not see the card, or when nothing was chosen to open', () => {
    draw({ read: ok(found([101])), tileOf: named })
    fireEvent.click(screen.getByText('Lamp 101'))
    expect(cards()).toHaveLength(0)
    cleanup()
    draw({ read: ok(found([101])), tileOf: named, taps: { ...taps, mayOpenDevice: false } })
    fireEvent.click(screen.getByText('Lamp 101'))
    expect(cards()).toHaveLength(0)
    cleanup()
    draw({
      read: ok(found([101])),
      tileOf: named,
      taps,
      one: { ...list(), tap: { kind: 'none' } },
    })
    fireEvent.click(screen.getByText('Lamp 101'))
    expect(cards()).toHaveLength(0)
    expect(openDevice).not.toHaveBeenCalled()
  })
})
