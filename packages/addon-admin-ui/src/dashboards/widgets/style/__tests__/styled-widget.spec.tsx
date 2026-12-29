/** A widget with a style: what it draws at each of its sizes, and what a press on it sends. */
import type { DeviceTile } from '@dominevo/types'
import { DashboardContentSchema, type DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import {
  alarmHome,
  alarmOff,
  alarmWithCode,
  blind,
  dimmerOn,
  fanOn,
  garage,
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
  camera,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  reading,
  scene,
  text as textOf,
} from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import type { GridSize } from '../../../model/layout'
import { type WidgetTaps, WidgetTapsContext } from '../../Tap'
import { WidgetCell } from '../../WidgetCell'
import { settlePrompt } from '../../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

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
const listSeries = vi.fn()
const query = vi.fn()
const batteryStatus = vi.fn()

const seriesOf = (key: string, unit = '°C') => ({
  key,
  scope: '',
  kind: 'gauge',
  unit,
  values: null,
  displayName: 'Temperature',
  source: 'cap',
})
const OF_SENSOR = seriesOf('cap:temperature-sensor.temperature')
const OF_THERMOSTAT = seriesOf('cap:climate-control.currentTemp')

/** Three hours of it: 18, 19 and 20. */
const dayFrom = async (input: unknown) => ({
  resolution: 'raw',
  series: [
    {
      scope: '',
      before: null,
      points: [18, 19, 20].map((v, at) => ({
        t: Number(field(input, 'from')) + (at + 1) * 3_600_000,
        count: 1,
        min: v,
        max: v,
        mean: v,
        twMean: v,
        last: v,
      })),
    },
  ],
})
const openDevice = vi.fn()

const field = (input: unknown, key: string): unknown =>
  typeof input === 'object' && input !== null ? Reflect.get(input, key) : undefined

beforeEach(() => {
  run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  openDevice.mockReset()
  listSeries.mockReset().mockResolvedValue([OF_SENSOR, OF_THERMOSTAT])
  query.mockReset().mockImplementation(dayFrom)
  const status = async (input: unknown) =>
    STYLE_STATUS.get(Number(field(input, 'deviceId'))) ?? null
  batteryStatus.mockReset().mockImplementation(status)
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
    'battery.getStatus': batteryStatus,
    'deviceHistory.listSeries': listSeries,
    'deviceHistory.query': query,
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

describe('simple, as it was drawn', () => {
  const FOUR: GridSize = { w: 4, h: 1 }
  const words = async (tile: DeviceTile, size: GridSize, over: Partial<DashboardWidget> = {}) => {
    const cell = await draw(tile, size, { ...styled(1, 'simple'), ...over })
    const seen = [...cell.querySelectorAll('p:not([aria-hidden="true"])')]
    return { cell, seen: seen.map((one) => one.textContent) }
  }

  it.each([
    [CELL, ['Online']],
    [STRIP, ['Garden', 'Online']],
    [{ w: 3, h: 1 }, ['Garden', 'Online']],
    [FOUR, ['Garden', 'Tap to see it live', 'Online']],
  ] as const)('a camera at %o', async (size, said) => {
    const drawn = await words({ ...camera(1, 'Garden'), stateText: textOf('Idle') }, size)
    expect(drawn.seen).toEqual(said)
    expect(drawn.cell.querySelectorAll('[data-camera-state]')).toHaveLength(size.w === 4 ? 1 : 0)
    expect(drawn.cell.querySelector('.text-2xl')).toBeNull()
  })

  it('a camera whose press does something else promises no live view', async () => {
    expect((await words(camera(1, 'Garden'), FOUR, { tap: { kind: 'none' } })).seen).toEqual([
      'Garden',
      'Online',
    ])
  })

  it('a camera that is away has no light, and says that', async () => {
    const { cell, seen } = await words({ ...camera(1, 'Garden'), state: 'offline' }, FOUR)
    expect(seen).toEqual(['Garden', 'Not reachable'])
    expect(cell.querySelector('[data-camera-state]')).toBeNull()
  })

  it('a sensor has the kind of its reading under the name', async () => {
    const temperature = reading(1, 'temperature', 'Bathroom', '21.4°')
    expect((await words(temperature, FOUR)).seen).toEqual(['Bathroom', 'Temperature', '21.4°'])
    cleanup()
    expect((await words(temperature, STRIP)).seen).toEqual(['Bathroom', '21.4°'])
    cleanup()
    // The value is of another reading than the one the sensor is named after.
    const two = { ...temperature, stateText: textOf('Normal'), value: textOf('48%') }
    expect((await words(two, FOUR)).seen).toEqual(['Bathroom', 'Normal', '48%'])
  })

  it('a player that plays does not run', async () => {
    for (const size of [CELL, STRIP, FOUR]) {
      const { cell } = await words(playerPlaying(1), size)
      expect(cell.textContent).not.toContain('Running')
      if (size.w !== 2) expect(cell.textContent).toContain('Playing')
      cleanup()
    }
    expect((await draw(playerPlaying(1), STRIP)).textContent).toContain('Playing')
  })

  it('a television that plays is not said to ring, in Italian', async () => {
    await i18n.changeLanguage('it')
    try {
      for (const size of [CELL, STRIP, FOUR]) {
        const { cell } = await words(playerPlaying(1), size)
        expect(cell.textContent).toContain('In riproduzione')
        expect(cell.textContent).not.toContain('Suona')
        // The whole words are cut in one cell: there they are only read out.
        if (size.w === 1) {
          expect(screen.getByText('Acceso')).toHaveAttribute('aria-hidden', 'true')
          expect(cell.querySelector('.sr-only')?.textContent).toBe('TV, In riproduzione')
        }
        cleanup()
      }
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it.each([
    ['offline', 'No answer', 'Not reachable'],
    ['unknown', 'Unknown', 'State unknown'],
  ] as const)('%s in one cell is short, and read out whole', async (state, short, whole) => {
    const { cell } = await words({ ...dimmerOn(1), state }, CELL)
    expect(screen.getByText(short)).toHaveAttribute('aria-hidden', 'true')
    expect(cell.querySelector('.sr-only')?.textContent).toBe(`Lamp, ${whole}`)
  })
})

describe('what was not read', () => {
  const LINK = 'Not read, try again'
  const REMOTE = reading(1, 'temperature', 'Remote', '21.4°')

  it('is read again by a press anywhere in the cell, one cell too', async () => {
    batteryStatus.mockRejectedValue(new Error('no answer'))
    for (const size of [CELL, STRIP, SQUARE]) {
      await draw(REMOTE, size, {
        ...widget('batt0001', 'battery', [1]),
        look: { style: 'chart' },
      })
      const link = screen.getByRole('button', { name: LINK })
      expect(link).toHaveClass('after:absolute', 'after:inset-0')
      batteryStatus.mockClear()
      fireEvent.click(link)
      await settled()
      expect(batteryStatus).toHaveBeenCalled()
      expect(openDevice).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('has the link it had without a style', async () => {
    batteryStatus.mockRejectedValue(new Error('no answer'))
    await draw(REMOTE, SQUARE, widget('batt0001', 'battery', [1]))
    expect(screen.getByRole('button', { name: LINK })).not.toHaveClass('after:absolute')
  })

  it('of an alarm is a button like its modes', async () => {
    const modes = vi.fn().mockRejectedValue(new Error('no answer'))
    hub.client = personClient({ 'alarmPanel.getStatus': modes }).client
    await draw(alarmHome(1), { w: 4, h: 2 })
    modes.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await settled()
    expect(modes).toHaveBeenCalled()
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
    settlePrompt()
    expect(dialog.textContent).toContain('Alarm: Arm away?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await settled()
    expect(run).not.toHaveBeenCalled()
    tap()
    await settled()
    settlePrompt()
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
    settlePrompt()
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
  expect(cell.textContent).toContain('Unknown')
  const presses = within(cell)
    .getAllByRole('button')
    .filter((one) => !one.getAttribute('aria-label')?.startsWith('Open the card'))
  expect(presses.length).toBeGreaterThan(0)
  for (const press of presses) {
    fireEvent.click(press)
    await settled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    settlePrompt()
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
      settlePrompt()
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

/** The buttons it draws, without the press that opens its card. */
const controlsOf = (cell: HTMLElement): HTMLElement[] =>
  within(cell)
    .queryAllByRole('button')
    .filter((one) => !one.getAttribute('aria-label')?.startsWith('Open the card'))
const labelsOf = (cell: HTMLElement): (string | null)[] =>
  controlsOf(cell).map((one) => one.getAttribute('aria-label'))

describe('a cover in two by two', () => {
  const moving: DeviceTile = {
    ...blind(1, 30),
    state: 'moving',
    stateText: textOf('Opening'),
    primary: actionOf('stop', 'Stop'),
  }

  it('has its two directions while it stands still', async () => {
    expect(labelsOf(await draw(blind(1), SQUARE))).toEqual(['Open', 'Close'])
  })

  it('has Stop while it moves, which runs at once', async () => {
    const cell = await draw(moving, SQUARE)
    expect(labelsOf(cell)).toEqual(['Stop'])
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ action: 'stop' })
  })

  it('has all three wherever they fit, moving or not', async () => {
    for (const tile of [moving, blind(1)]) {
      for (const size of [STRIP, { w: 4, h: 1 }, { w: 2, h: 3 }, { w: 4, h: 2 }]) {
        expect(labelsOf(await draw(tile, size))).toEqual(['Open', 'Stop', 'Close'])
        cleanup()
      }
    }
  })
})

describe('a garage, a gate and a motorised door', () => {
  const wayIn = (role: string, over: Partial<DeviceTile> = {}): DeviceTile => ({
    ...garage(1, 'Way in'),
    role,
    ...over,
  })
  const SIZES: readonly GridSize[] = [
    CELL,
    STRIP,
    { w: 4, h: 1 },
    SQUARE,
    { w: 2, h: 3 },
    { w: 4, h: 2 },
  ]
  const WAYS = ['garage', 'gate', 'door'].flatMap((role) => [
    [role, 'with its position', wayIn(role)] as const,
    [role, 'without one', wayIn(role, { secondary: [] })] as const,
  ])

  it.each(
    WAYS,
  )('%s, %s, asks before it opens or closes at every size', async (_role, _how, tile) => {
    const asked = new Set<string | null>()
    for (const size of SIZES) {
      const cell = await draw(tile, size)
      for (const press of controlsOf(cell)) {
        const label = press.getAttribute('aria-label')
        if (label === 'Stop') continue
        fireEvent.click(press)
        await settled()
        const dialog = screen.getByRole('dialog')
        settlePrompt()
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await settled()
        asked.add(label)
      }
      cleanup()
    }
    expect([...asked]).toEqual(['Open', 'Close'])
    expect(run).not.toHaveBeenCalled()
  })

  it.each(WAYS)('%s, %s, moves after yes, and once', async (_role, _how, tile) => {
    await draw(tile, SQUARE)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await settled()
    settlePrompt()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open' }))
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ action: 'open' })
  })

  it.each(['garage', 'gate', 'door'])('%s has no bar to move', async (role) => {
    for (const size of SIZES) {
      const cell = await draw(wayIn(role), size)
      expect(within(cell).queryByRole('slider')).toBeNull()
      cleanup()
    }
  })
})

describe('a scene that cannot be run', () => {
  const NIGHT = { ...scene(1), primary: null, rowActions: [] }
  const running: DeviceTile = { ...NIGHT, state: 'running', stateText: textOf('Running') }
  const unknown: DeviceTile = { ...NIGHT, state: 'unknown', stateText: textOf('—') }
  const watched: DeviceTile = { ...NIGHT, primaryGated: true }
  const pressable = (cell: HTMLElement): HTMLElement[] =>
    within(cell)
      .queryAllByRole('button')
      .filter((one) => !one.getAttribute('aria-label')?.startsWith('Open the card'))

  it.each<readonly [string, DeviceTile, string]>([
    ['runs', running, 'Running'],
    ['never told its state', unknown, 'Scene'],
    ['is only looked at', watched, 'Scene'],
  ])('because it %s keeps its icon, its name and its state', async (_why, tile, state) => {
    for (const size of [STRIP, SQUARE]) {
      const cell = await draw(tile, size)
      expect(screen.getByText('Good night')).toBeVisible()
      expect(screen.getByText(state)).toBeVisible()
      expect(cell.querySelector('svg')).not.toBeNull()
      expect(cell.textContent).not.toMatch(/tap/i)
      expect(pressable(cell)).toHaveLength(0)
      cleanup()
    }
    const cell = await draw(tile, CELL)
    expect(screen.getByText('Good night')).toBeVisible()
    expect(pressable(cell)).toHaveLength(0)
  })

  it('and runs says so while a second press is still offered', async () => {
    const again: DeviceTile = { ...scene(1), state: 'running', stateText: textOf('Running') }
    const cell = await draw(again, STRIP)
    expect(cell.textContent).toContain('Running')
    expect(screen.getByRole('button', { name: 'Good night: Run' })).toBeTruthy()
  })
})

describe('a chart', () => {
  const BATHROOM = reading(1, 'temperature', 'Bathroom', '21.4°')
  const CHART_SIZES: readonly GridSize[] = [
    STRIP,
    { w: 4, h: 1 },
    SQUARE,
    { w: 4, h: 2 },
    { w: 6, h: 2 },
  ]
  const lines = (): HTMLElement[] => screen.queryAllByRole('img', { name: /Bathroom/ })

  it.each(CHART_SIZES)('at $w x $h says the value once, over its line', async (size) => {
    const cell = await draw(BATHROOM, size, styled(1, 'chart'))
    expect(screen.getAllByText('21.4°')).toHaveLength(1)
    expect(lines()).toHaveLength(1)
    expect(within(cell).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(within(cell).getByRole('button', { name: 'Open the card of Bathroom' }))
    expect(openDevice).toHaveBeenCalledWith(1)
  })

  it('has values and hours at its sides from six by three', async () => {
    const cell = await draw(BATHROOM, { w: 6, h: 3 }, styled(1, 'chart'))
    expect(cell.querySelector('[data-chart-kind="lines"]')).not.toBeNull()
    expect(screen.getAllByText('21.4°')).toHaveLength(1)
    cleanup()
    const lower = await draw(BATHROOM, { w: 6, h: 2 }, styled(1, 'chart'))
    expect(lower.querySelector('[data-chart-kind="lines"]')).toBeNull()
  })

  it('of a thermostat is of what it measures, not of what is asked of it', async () => {
    const cell = await draw(thermostat(1, 'heating'), { w: 4, h: 2 }, styled(1, 'chart'))
    expect(screen.getByText('19.5°')).toBeTruthy()
    expect(screen.queryByText('21°')).toBeNull()
    expect(query.mock.calls[0]?.[0]).toMatchObject({ key: OF_THERMOSTAT.key })
    // The present value is in the range of the day.
    expect(cell.textContent).toContain('18° to 20°')
  })

  it.each([
    STRIP,
    { w: 4, h: 1 },
    SQUARE,
    { w: 4, h: 2 },
  ])('at $w x $h tells a refusal, a failure and no history apart, and keeps the value', async (size) => {
    const said = async (): Promise<string> => {
      const cell = await draw(BATHROOM, size, styled(1, 'chart'))
      const words = cell.textContent ?? ''
      expect(words).toContain('21.4°')
      expect(lines()).toHaveLength(0)
      cleanup()
      return words
    }
    listSeries.mockRejectedValue(forbidden())
    expect(await said()).toContain('The history is not available to you.')
    listSeries.mockResolvedValue([])
    const none = await said()
    listSeries.mockRejectedValue(new Error('no answer'))
    const failed = await said()
    expect(failed).not.toBe(none)
    expect(failed).toMatch(/again|not be read|not read/i)
  })

  it('of a reading nobody knows says so, and no number', async () => {
    // Beside an icon two columns have no room for the whole words in every language.
    for (const [size, said] of [
      [STRIP, 'Unknown'],
      [SQUARE, 'Unknown'],
      [{ w: 4, h: 1 }, 'State unknown'],
      [{ w: 4, h: 2 }, 'State unknown'],
    ] as const) {
      const unknown: DeviceTile = { ...BATHROOM, state: 'unknown' }
      const cell = await draw(unknown, size, styled(1, 'chart'))
      expect(screen.getByText(said)).toBeTruthy()
      expect(cell.textContent).not.toMatch(/\d/)
      cleanup()
    }
  })

  it('of a device that is away says that, and reads nothing', async () => {
    const away: DeviceTile = { ...BATHROOM, state: 'offline' }
    const cell = await draw(away, SQUARE, styled(1, 'chart'))
    expect(cell.textContent).toContain('Not reachable')
    expect(listSeries).not.toHaveBeenCalled()
  })

  it('draws the reading that was chosen for the widget', async () => {
    const chosen = seriesOf('cap:pressure-sensor.pressure', 'hPa')
    listSeries.mockResolvedValue([OF_SENSOR, chosen])
    const one = widget('chart001', 'sensor-chart', [1], { series: chosen.key })
    await draw(BATHROOM, STRIP, { ...one, look: { style: 'chart' } })
    expect(query.mock.calls[0]?.[0]).toMatchObject({ key: chosen.key })
    expect(screen.queryByText('21.4°')).toBeNull()
  })

  it('without a style is drawn as before', async () => {
    const plain = widget('chart001', 'sensor-chart', [1])
    const before = (await draw(BATHROOM, STRIP, plain)).innerHTML
    cleanup()
    const styledOne = await draw(BATHROOM, STRIP, { ...plain, look: { style: 'chart' } })
    expect(styledOne.innerHTML).not.toBe(before)
    cleanup()
    const odd = await draw(BATHROOM, STRIP, { ...plain, look: { style: 'hologram' } })
    expect(odd.innerHTML).toBe(before)
  })
})

describe('a battery', () => {
  const REMOTE = reading(1, 'temperature', 'Remote', '21.4°')
  const of = (style?: string): DashboardWidget => ({
    ...widget('batt0001', 'battery', [1]),
    ...(style !== undefined && { look: { style } }),
  })
  const bar = (cell: HTMLElement): Element | null => cell.querySelector('[role="progressbar"]')
  const FORMS = [STRIP, { w: 4, h: 1 }, SQUARE] as const

  it.each(FORMS)('at $w x $h says how much is left once, over its bar', async (size) => {
    batteryStatus.mockResolvedValue({ ...STYLE_STATUS.get(255) })
    const cell = await draw(REMOTE, size, of('chart'))
    expect(screen.getAllByText('12%')).toHaveLength(1)
    expect(cell.textContent).toContain(size.w === 4 ? 'Battery low' : 'Low')
    expect(bar(cell)).not.toBeNull()
  })

  it.each(FORMS)('at $w x $h draws no bar for a level nobody knows', async (size) => {
    batteryStatus.mockResolvedValue({ ...STYLE_STATUS.get(255), level: null })
    const cell = await draw(REMOTE, size, of('chart'))
    expect(screen.getByText(size.w === 4 ? 'State unknown' : 'Unknown')).toBeTruthy()
    expect(cell.textContent).not.toMatch(/\d/)
    expect(bar(cell)).toBeNull()
  })

  it('that only says low or normal has no number and no bar', async () => {
    batteryStatus.mockResolvedValue({ ...STYLE_STATUS.get(255), level: 15, binary: true })
    const cell = await draw(REMOTE, SQUARE, of('chart'))
    expect(screen.getByText('Low')).toBeTruthy()
    expect(cell.textContent).not.toMatch(/\d/)
    expect(bar(cell)).toBeNull()
  })

  it.each(FORMS)('at $w x $h tells a refusal and a failure apart', async (size) => {
    batteryStatus.mockRejectedValue(forbidden())
    const refused = (await draw(REMOTE, size, of('chart'))).textContent
    cleanup()
    batteryStatus.mockRejectedValue(new Error('no answer'))
    const cell = await draw(REMOTE, size, of('chart'))
    expect(refused).toContain('Remote')
    expect(cell.textContent).not.toBe(refused)
    for (const words of [refused, cell.textContent]) expect(words).not.toMatch(/\d/)
  })

  it('simple says it in one line', async () => {
    batteryStatus.mockResolvedValue({ ...STYLE_STATUS.get(255) })
    const cell = await draw(REMOTE, STRIP, of('simple'))
    expect(cell.textContent).toContain('Battery at 12%')
    // Not what the tile of the device says.
    expect(cell.textContent).not.toContain('21.4°')
  })
})

describe('the image of a player', () => {
  const SPEAKER = playerPlaying(249, 'Speaker')
  const image = styled(249, 'image')
  const cover = (cell: HTMLElement): Element | null => cell.querySelector('img')
  const names = (cell: HTMLElement): (string | null)[] =>
    within(cell)
      .getAllByRole('button')
      .map((one) => one.getAttribute('aria-label') ?? one.textContent)
      .filter((one) => !one?.startsWith('Open the card'))

  it('in two by two has its one button over the cover', async () => {
    const cell = await draw(SPEAKER, SQUARE, image)
    expect(cover(cell)).not.toBeNull()
    expect(cell.textContent).toMatch(/Evening song.*Speaker/)
    expect(cell.textContent).not.toContain('The Artist')
    expect(names(cell)).toEqual(['Pause'])
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    await settled()
    expect(run).toHaveBeenCalledTimes(1)
    expect(openDevice).not.toHaveBeenCalled()
  })

  it('in two by three has the tracks under it, and no volume', async () => {
    const cell = await draw(SPEAKER, { w: 2, h: 3 }, image)
    expect(cover(cell)).not.toBeNull()
    expect(names(cell)).toEqual(['Previous', 'Pause', 'Next'])
    expect(within(cell).queryByRole('slider')).toBeNull()
  })

  it.each([
    { w: 4, h: 3 },
    { w: 4, h: 4 },
  ])('in $w by $h has the volume too', async (size) => {
    const cell = await draw(SPEAKER, size, image)
    expect(names(cell)).toEqual(['Previous', 'Pause', 'Next', 'Mute'])
    expect(within(cell).getByRole('slider', { name: 'Volume' })).toBeTruthy()
  })

  it('has its icon in the place of a cover that does not open', async () => {
    const cell = await draw(SPEAKER, SQUARE, image)
    fireEvent.error(cover(cell) ?? never())
    expect(cover(cell)).toBeNull()
    expect(cell.textContent).toContain('Evening song')
  })

  it('that is off says so, and can be turned on', async () => {
    for (const size of [SQUARE, { w: 2, h: 3 }]) {
      const cell = await draw(playerOff(260, 'Speaker'), size, styled(260, 'image'))
      expect(cover(cell)).toBeNull()
      expect(cell.textContent).toMatch(/Speaker.*Off/)
      expect(names(cell)).toEqual(['Turn on'])
      cleanup()
    }
  })

  it('has nothing to press for who may only look', async () => {
    const watched = { ...SPEAKER, primary: null, primaryGated: true, rowActions: [] }
    for (const size of [SQUARE, { w: 4, h: 3 }]) {
      const cell = await draw(watched, size, image)
      expect(cover(cell)).not.toBeNull()
      expect(names(cell)).toEqual([])
      cleanup()
    }
  })

  it('of another device is not drawn', async () => {
    const lamp = await draw(dimmerOn(1), SQUARE, styled(1, 'image'))
    expect(cover(lamp)).toBeNull()
    expect(within(lamp).getByRole('slider')).toBeTruthy()
  })
})

describe('the image of a camera', () => {
  const plain = widget('came0001', 'camera', [1], { fit: 'contain' })
  const inStyle = (style: string): DashboardWidget => ({ ...plain, look: { style } })

  it.each([
    STRIP,
    SQUARE,
    { w: 4, h: 2 },
    { w: 4, h: 3 },
    { w: 6, h: 3 },
  ])('at $w x $h is the camera as it is without a style', async (size) => {
    const before = (await draw(camera(1), size, plain)).innerHTML
    cleanup()
    const cell = await draw(camera(1), size, inStyle('image'))
    expect(cell.innerHTML).toBe(before)
    expect(within(cell).getByRole('button', { name: /live/i })).toBeTruthy()
    expect(within(cell).queryByRole('button', { name: /Open the card/ })).toBeNull()
  })

  it('that is away keeps its last picture, as without a style', async () => {
    const away: DeviceTile = { ...camera(1), state: 'offline' }
    const before = (await draw(away, SQUARE, plain)).innerHTML
    cleanup()
    expect((await draw(away, SQUARE, inStyle('image'))).innerHTML).toBe(before)
  })

  it('has none in the simple style, which opens its card', async () => {
    const cell = await draw(camera(1), STRIP, inStyle('simple'))
    expect(cell.querySelector('[data-camera-state]')).toBeNull()
    fireEvent.click(within(cell).getByRole('button', { name: /Open the card/ }))
    expect(openDevice).toHaveBeenCalledWith(1)
  })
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
