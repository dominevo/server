/** A widget with a style: what it draws at each of its sizes, and what a press on it sends. */
import type { DeviceTile } from '@dominevo/types'
import { DashboardContentSchema, type DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import {
  alarmHome,
  alarmOff,
  alarmWithCode,
  dimmerOn,
  fanOn,
  thermostat,
} from '../../../__fixtures__/controls'
import {
  DEMO_STYLES,
  STYLE_DETAILS,
  STYLE_STATUS,
  STYLE_TILES,
} from '../../../__fixtures__/demo-styles'
import { DEMO_TILES } from '../../../__fixtures__/demo-home'
import { widget } from '../../../__fixtures__/documents'
import { forbidden, personClient } from '../../../__fixtures__/person-client'
import {
  action as actionOf,
  lockLocked,
  lockUnknown,
  offline,
  reading,
  scene,
} from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import type { GridSize } from '../../../model/layout'
import { type WidgetTaps, WidgetTapsContext } from '../../Tap'
import { WidgetCell } from '../../WidgetCell'

const hub = vi.hoisted((): { client: unknown } => ({ client: null }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
// Two cells: the plain tile draws the buttons that fit.
vi.mock('../../use-element-size', () => ({
  useElementSize: () => ({ ref: () => undefined, size: { width: 160, height: 94 } }),
}))
vi.mock('../../../data/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const run = vi.fn()
const openDevice = vi.fn()

const field = (input: unknown, key: string): unknown =>
  typeof input === 'object' && input !== null ? Reflect.get(input, key) : undefined

beforeEach(() => {
  run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  openDevice.mockReset()
  const status = async (input: unknown) =>
    STYLE_STATUS.get(Number(field(input, 'deviceId'))) ?? null
  hub.client = personClient({
    'deviceTiles.run': run,
    'deviceTiles.runControl': run,
    'deviceTiles.getDetail': async (input) => {
      const detail = STYLE_DETAILS.find((one) => one.tile.authority === field(input, 'deviceId'))
      if (!detail) throw forbidden()
      return { unchanged: false, revision: 'd', detail }
    },
    'alarmPanel.getStatus': status,
    'mediaPlayer.getStatus': status,
  }).client
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const settled = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r))))

const styled = (deviceId: number, style: string): DashboardWidget => ({
  ...widget('tile0001', 'device-tile', [deviceId]),
  look: { style },
})

async function draw(
  tile: DeviceTile,
  size: GridSize,
  one: DashboardWidget = styled(tile.authority, 'control'),
): Promise<HTMLElement> {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale: false,
    connected: true,
    reload: () => undefined,
    replace: () => undefined,
    settle: () => undefined,
  }
  const taps: WidgetTaps = { pageTitle: () => undefined, openPage: () => undefined, openDevice }
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { container } = render(
    <QueryClientProvider client={queries}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <WidgetTapsContext.Provider value={taps}>
            <PageTilesContext.Provider value={page}>
              <WidgetCell widget={one} size={size} />
            </PageTilesContext.Provider>
          </WidgetTapsContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  await settled()
  await waitFor(() => expect(queries.isFetching()).toBe(0))
  await settled()
  return container
}

const CELL: GridSize = { w: 1, h: 1 }
const STRIP: GridSize = { w: 2, h: 1 }
const SQUARE: GridSize = { w: 2, h: 2 }

const WIDGETS = DEMO_STYLES.pages.flatMap(({ sections, layouts }) =>
  sections.flatMap((section) =>
    section.widgets.flatMap((one) => {
      const item = layouts.phone?.sections
        .flatMap(({ widgets }) => widgets)
        .find(({ id }) => id === one.id)
      const tile = STYLE_TILES.find(({ authority }) => authority === one.devices[0])
      return item && tile
        ? [{ what: section.title, one, tile, size: { w: item.w, h: item.h } }]
        : []
    }),
  ),
)

describe('every size of every style', () => {
  it('is in the demo, which the hub would store', () => {
    expect(WIDGETS.length).toBeGreaterThan(70)
    expect(DashboardContentSchema.safeParse(DEMO_STYLES).error?.issues).toBeUndefined()
  })

  it.each(
    WIDGETS,
  )('$what, $one.look.style at $size.w x $size.h says whose it is', async (drawn) => {
    const cell = await draw(drawn.tile, drawn.size, drawn.one)
    // Written, or read out with what a press does where there is no room for it.
    const said = [...cell.querySelectorAll('[aria-label]')].map((one) =>
      one.getAttribute('aria-label'),
    )
    expect([cell.textContent, ...said].join(' ')).toContain(drawn.tile.name)
    // Nothing that can be pressed is without a name.
    for (const button of within(cell).queryAllByRole('button'))
      expect(button).toHaveAccessibleName()
  })
})

describe('simple', () => {
  it('has nothing to press but the card of the device', async () => {
    const cell = await draw(dimmerOn(1), STRIP, styled(1, 'simple'))
    expect(within(cell).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(within(cell).getByRole('button', { name: 'Open the card of Lamp' }))
    expect(openDevice).toHaveBeenCalledWith(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('in four cells says the value large, and the state once', async () => {
    const cell = await draw(dimmerOn(1), { w: 4, h: 1 }, styled(1, 'simple'))
    expect(cell.textContent).toMatch(/Lamp.*On.*60%/)
    expect(screen.getAllByText('On')).toHaveLength(1)
  })

  it('of a thermostat says what is asked of it, and what there is', async () => {
    const cell = await draw(thermostat(1, 'heating'), { w: 4, h: 1 }, styled(1, 'simple'))
    expect(cell.textContent).toContain('Heating · now 19.5°')
    expect(screen.getByText('21°')).toBeTruthy()
  })
})

describe('a control in one cell', () => {
  it('acts at once', async () => {
    await draw(dimmerOn(1), CELL)
    fireEvent.click(screen.getByRole('button', { name: 'Lamp: Turn off' }), { detail: 1 })
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ action: 'turnOff' })
    expect(openDevice).not.toHaveBeenCalled()
  })

  it('pressed long opens the card, and does not act', async () => {
    await draw(dimmerOn(1), CELL)
    vi.useFakeTimers()
    const button = screen.getByRole('button', { name: 'Lamp: Turn off' })
    fireEvent.pointerDown(button, { button: 0, clientX: 5, clientY: 5 })
    act(() => void vi.advanceTimersByTime(600))
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    expect(openDevice).toHaveBeenCalledWith(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('does neither while the finger scrolls the page', async () => {
    await draw(dimmerOn(1), CELL)
    vi.useFakeTimers()
    const button = screen.getByRole('button', { name: 'Lamp: Turn off' })
    fireEvent.pointerDown(button, { button: 0, clientX: 5, clientY: 5 })
    fireEvent.pointerMove(button, { clientX: 5, clientY: 40 })
    act(() => void vi.advanceTimersByTime(600))
    expect(openDevice).not.toHaveBeenCalled()
  })

  it.each<readonly [string, DashboardWidget['tap']]>([
    ['nothing', { kind: 'none' }],
    ['another page', { kind: 'page', pageId: 'pagebeds' }],
  ])('pressed long opens the card also when a press is set to do %s', async (_what, tap) => {
    await draw(dimmerOn(1), CELL, { ...styled(1, 'control'), ...(tap && { tap }) })
    vi.useFakeTimers()
    const button = screen.getByRole('button', { name: 'Lamp: Turn off' })
    fireEvent.pointerDown(button, { button: 0, clientX: 5, clientY: 5 })
    act(() => void vi.advanceTimersByTime(600))
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    expect(openDevice).toHaveBeenCalledWith(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('held long after the finger moved does nothing', async () => {
    await draw(dimmerOn(1), CELL)
    vi.useFakeTimers()
    const button = screen.getByRole('button', { name: 'Lamp: Turn off' })
    fireEvent.pointerDown(button, { button: 0, clientX: 5, clientY: 5 })
    fireEvent.pointerMove(button, { clientX: 5, clientY: 20 })
    act(() => void vi.advanceTimersByTime(600))
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    expect(openDevice).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('of a disarmed alarm asks before it arms, and runs only after yes', async () => {
    await draw(alarmOff(1), CELL)
    const tap = (): boolean =>
      fireEvent.click(screen.getByRole('button', { name: 'Alarm: Arm away' }), { detail: 1 })
    tap()
    await settled()
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Alarm: Arm away?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await settled()
    expect(run).not.toHaveBeenCalled()
    tap()
    await settled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Arm away' }))
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ action: 'armAway' })
  })

  it('of an alarm that needs a code only opens its card', async () => {
    await draw(alarmWithCode(1), CELL)
    fireEvent.click(screen.getByRole('button', { name: 'Open the card of Alarm' }))
    expect(openDevice).toHaveBeenCalledWith(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('of a lock asks first', async () => {
    await draw(lockLocked(1), CELL)
    fireEvent.click(screen.getByRole('button', { name: 'Front door: Unlock' }))
    await settled()
    expect(run).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Unlock' }))
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
  })
})

it('a lock asks also for what the hub asks nothing for', async () => {
  const locked = lockLocked(1)
  const unlocked: DeviceTile = {
    ...locked,
    state: 'unlocked',
    primary: { ...(locked.primary ?? never()), id: 'lock', confirm: null },
    rowActions: [],
  }
  const cell = await draw(unlocked, SQUARE)
  fireEvent.click(within(cell).getAllByRole('button')[0] ?? never())
  await settled()
  expect(run).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('a lock whose state nobody knows asks too', async () => {
  const cell = await draw(lockUnknown(1), SQUARE)
  expect(cell.textContent).toContain('State unknown')
  const presses = within(cell)
    .getAllByRole('button')
    .filter((one) => !one.getAttribute('aria-label')?.startsWith('Open the card'))
  expect(presses.length).toBeGreaterThan(0)
  for (const press of presses) {
    fireEvent.click(press)
    await settled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await settled()
  }
  expect(run).not.toHaveBeenCalled()
})

it('an alarm asks before any of its modes', async () => {
  await draw(alarmOff(1), { w: 4, h: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Away' }))
  await settled()
  expect(run).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('an alarm that needs a code keeps its modes', async () => {
  await draw(alarmWithCode(1), { w: 4, h: 2 })
  expect(screen.getByRole('button', { name: 'Away' })).toBeEnabled()
})

it('a device whose state nobody knows keeps both its buttons', async () => {
  const heater: DeviceTile = {
    ...lockUnknown(1, 'Boiler'),
    kind: 'heater',
    role: 'heater',
    guarded: false,
    pair: [actionOf('turnOn', 'Turn on'), actionOf('turnOff', 'Turn off')],
  }
  for (const size of [STRIP, SQUARE]) {
    const plain = (await draw(heater, size, widget('tile0001', 'device-tile', [1]))).innerHTML
    cleanup()
    const drawn = await draw(heater, size)
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled()
    // In the style it was given, not as a widget without one.
    expect(drawn.innerHTML).not.toBe(plain)
    cleanup()
  }
})

it('a thermostat whose target nobody told keeps its button', async () => {
  // What the demo home has: a target to step and no temperature, which no form holds.
  const tile = DEMO_TILES.get(113) ?? never()
  await draw(tile, STRIP)
  expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled()
})

describe('without a style, as those already placed and those of a room', () => {
  const placed = widget('tile0001', 'device-tile', [1])
  const buttons = (cell: HTMLElement): HTMLElement[] =>
    within(cell)
      .getAllByRole('button')
      .filter((one) => !one.getAttribute('aria-label')?.startsWith('Open the card'))

  it.each<readonly [string, DeviceTile, GridSize, DashboardWidget]>([
    ['an alarm', alarmOff(1), STRIP, placed],
    ['a large alarm', alarmOff(1), { w: 4, h: 2 }, placed],
    ['an alarm of a room', alarmOff(1), STRIP, styled(1, 'control')],
    ['a lock', { ...lockUnknown(1), pair: [actionOf('lock', 'Lock')] }, STRIP, placed],
    ['a large lock', { ...lockUnknown(1), pair: [actionOf('lock', 'Lock')] }, SQUARE, placed],
  ])('%s asks at every press', async (_what, tile, size, one) => {
    const cell = await draw(tile, size, one)
    const enabled = buttons(cell).filter((button) => !button.hasAttribute('disabled'))
    expect(enabled.length).toBeGreaterThan(0)
    for (const button of enabled) {
      fireEvent.click(button)
      await settled()
      const dialog = screen.getByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await settled()
    }
    expect(run).not.toHaveBeenCalled()
  })
})

it('an alarm in one row still says its name', async () => {
  const cell = await draw(alarmHome(1), { w: 4, h: 1 })
  expect(cell.textContent).toContain('Alarm')
})

it('a scene in one row runs when it is pressed anywhere', async () => {
  await draw(scene(1), STRIP)
  fireEvent.click(screen.getByRole('button', { name: 'Good night: Run' }))
  await settled()
  expect(run).toHaveBeenCalledTimes(1)
})

describe('a device that is not what the style was chosen for', () => {
  it('is drawn simple when there is nothing to command', async () => {
    const cell = await draw(reading(1, 'temperature', 'Bathroom', '21.4°'), SQUARE)
    expect(cell.textContent).toContain('Bathroom')
    expect(cell.textContent).toContain('21.4°')
    const control = cell.innerHTML
    cleanup()
    const temperature = reading(1, 'temperature', 'Bathroom', '21.4°')
    expect((await draw(temperature, SQUARE, styled(1, 'simple'))).innerHTML).toBe(control)
  })

  it('says it is away, at any size', async () => {
    for (const size of [CELL, STRIP, SQUARE]) {
      const cell = await draw(offline(1), size)
      expect(cell.textContent).toContain('Not reachable')
      cleanup()
    }
  })

  it('is drawn at a size of another style', async () => {
    const cell = await draw(fanOn(1), { w: 3, h: 4 })
    expect(within(cell).getByRole('slider')).toBeTruthy()
  })
})

it('a widget without a style, or with one nobody knows, is drawn as before', async () => {
  const plain = await draw(dimmerOn(1), STRIP, widget('tile0001', 'device-tile', [1]))
  const before = plain.innerHTML
  cleanup()
  const unknown = await draw(dimmerOn(1), STRIP, styled(1, 'hologram'))
  expect(unknown.innerHTML).toBe(before)
  cleanup()
  const simple = await draw(dimmerOn(1), STRIP, styled(1, 'simple'))
  expect(simple.innerHTML).not.toBe(before)
})

function never(): never {
  throw new Error('not in the fixture')
}
