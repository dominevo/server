/** The large controls and the tiles of one cell: what is drawn, what is sent and what opens. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import {
  ALARM_STATUS,
  alarmHome,
  alarmOff,
  alarmVacation,
  alarmWithCode,
  blind,
  colourDetail,
  dimmerOff,
  dimmerOn,
  fanDetail,
  fanOn,
  garage,
  PLAYER_STATUS,
  siren,
  thermostat,
  VACATION_STATUS,
  vacuum,
} from '../../__fixtures__/controls'
import { widget } from '../../__fixtures__/documents'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import {
  camera,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  playerWithMute,
} from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext, type TileRead } from '../../data/page-tiles'
import type { GridSize } from '../../model/layout'
import { WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted(() => ({
  run: vi.fn(),
  runControl: vi.fn(),
  detail: vi.fn(),
  tiles: vi.fn(),
  alarm: vi.fn(),
  player: vi.fn(),
}))
/** Whoever looks at these is no administrator. */
const person = personClient({
  'deviceTiles.run': hub.run,
  'deviceTiles.runControl': hub.runControl,
  'deviceTiles.listSections': async () => NO_CONTAINERS,
  'deviceTiles.getTiles': hub.tiles,
  'deviceTiles.getDetail': hub.detail,
  'alarmPanel.getStatus': hub.alarm,
  'mediaPlayer.getStatus': hub.player,
})
const changed = new Set<(event: unknown) => void>()
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
  useLiveEvent: (_category: unknown, tell: (event: unknown) => void) => {
    changed.add(tell)
  },
}))
vi.mock('../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const openDevice = vi.fn()
const page = { reload: vi.fn(), replace: vi.fn(), settle: vi.fn() }

function ui(one: DashboardWidget, size: GridSize, read: TileRead) {
  const tiles: PageTiles = { tileOf: () => read, stale: false, connected: true, ...page }
  return (
    <ConfirmDialogProvider>
      <MemoryRouter>
        <PageTilesContext.Provider value={tiles}>
          <WidgetTapsContext.Provider
            value={{ pageTitle: () => undefined, openPage: () => undefined, openDevice }}
          >
            <WidgetCell widget={one} size={size} />
          </WidgetTapsContext.Provider>
        </PageTilesContext.Provider>
      </MemoryRouter>
    </ConfirmDialogProvider>
  )
}

const ONE = { w: 1, h: 1 }
const TALL = { w: 2, h: 3 }
const SQUARE = { w: 2, h: 2 }
const WIDE = { w: 4, h: 2 }
const PLAYER = { w: 4, h: 3 }

function draw(shown: DeviceTile, size: GridSize, config: DashboardWidget['config'] = {}) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const one = widget('tile0001', 'device-tile', [101], config)
  const at = (now: DeviceTile) => (
    <QueryClientProvider client={queries}>
      {ui(one, size, { status: 'ok', tile: now })}
    </QueryClientProvider>
  )
  hub.tiles.mockResolvedValue({ unchanged: false, revision: 't', tiles: [shown] })
  const view = render(at(shown))
  return { ...view, now: (next: DeviceTile) => view.rerender(at(next)) }
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
/** Tapped in the middle of a bar 100 wide and 200 tall. */
function tapBar(name: string, clientX = 50, clientY = 100): void {
  const bar = screen.getByRole('slider', { name })
  const at = { pointerId: 1, pointerType: 'mouse', button: 0, clientX, clientY }
  fireEvent.pointerDown(bar, at)
  fireEvent.pointerUp(bar, at)
  fireEvent.click(bar, at)
}
const runs = () => hub.run.mock.calls.map(([{ action, value }]) => [action, value])

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 200),
  )
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  hub.runControl.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  hub.detail.mockReset().mockRejectedValue(forbidden())
  hub.tiles.mockReset()
  hub.alarm.mockReset().mockResolvedValue(null)
  hub.player.mockReset().mockResolvedValue(null)
  changed.clear()
  openDevice.mockReset()
  for (const mock of Object.values(page)) mock.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  expect(person.refused).toEqual([])
})

describe('one cell', () => {
  it('says the value, and the name to who listens; or the other way round', () => {
    draw(dimmerOn(101), ONE)
    expect(screen.getByText('60%').className).not.toContain('sr-only')
    expect(screen.getByText('Lamp').className).toContain('sr-only')
    cleanup()
    draw(dimmerOn(101), ONE, { line: 'name' })
    expect(screen.getByText('Lamp').className).not.toContain('sr-only')
    expect(screen.getByText('60%').className).toContain('sr-only')
    cleanup()
    draw(lockLocked(101), ONE)
    expect(screen.getByText('Locked')).toBeTruthy()
  })

  it('tells what cannot be reached and what is not known from what is off', () => {
    const { container } = draw(offline(101), ONE)
    expect(container.querySelector('[data-look="offline"]')?.textContent).toContain('Not reachable')
    cleanup()
    const unknown = draw(lockUnknown(101), ONE).container
    expect(unknown.querySelector('[data-look="unknown"]')?.textContent).toContain('State unknown')
    cleanup()
    render(ui(widget('tile0001', 'device-tile', [101]), ONE, { status: 'gone' }))
    expect(document.querySelector('[data-look="missing"]')?.textContent).toContain('Not available')
  })

  it('has no control, and a press opens the device', () => {
    draw(dimmerOn(101), ONE)
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull()
    fireEvent.click(screen.getByText('60%'))
    expect(openDevice).toHaveBeenCalledWith(101)
  })
})

describe('a light', () => {
  it('sets its level with the bar, which never opens the card; a press beside it does', async () => {
    draw(dimmerOn(101), TALL)
    tapBar('Level')
    await waitFor(() => expect(runs()).toEqual([['setLevel', 50]]))
    expect(openDevice).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Lamp'))
    expect(openDevice).toHaveBeenCalledWith(101)
  })

  it('goes back when the command fails, and says so', async () => {
    hub.run.mockRejectedValue(new Error('no'))
    draw(dimmerOn(101), TALL)
    tapBar('Level')
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('50%')
    await screen.findByRole('status')
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('60%')
  })

  it('has a colour button only when the device has colours', async () => {
    draw(dimmerOn(101), TALL)
    await waitFor(() => expect(hub.detail).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Colour' })).toBeNull()
    cleanup()
    hub.detail.mockResolvedValue({ unchanged: false, revision: 'r', detail: colourDetail(101) })
    draw(dimmerOn(101), TALL)
    fireEvent.click(await screen.findByRole('button', { name: 'Colour' }))
    fireEvent.click(await screen.findByText('Red'))
    await waitFor(() =>
      expect(hub.runControl).toHaveBeenCalledWith(
        expect.objectContaining({ controlId: 'color.red' }),
        expect.anything(),
      ),
    )
  })

  it('is lit in its tone only while it is on', () => {
    const { container, now } = draw(dimmerOn(101), TALL)
    const fill = () => container.querySelector('[data-fill]')?.className
    expect(fill()).toContain('bg-primary-fill')
    expect(button('Turn off').className).toContain('bg-primary-fill')
    now(dimmerOff(101))
    expect(fill()).not.toContain('bg-primary-fill')
    expect(button('Turn on').className).not.toContain('bg-primary-fill')
  })
})

describe('a cover', () => {
  it('fills from the top with what is shut, and moves', async () => {
    const { container } = draw(blind(101, 60), TALL)
    expect(container.querySelector<HTMLElement>('[data-fill]')?.style.height).toBe('40%')
    fireEvent.click(button('Stop'))
    await waitFor(() => expect(runs()).toEqual([['stop', undefined]]))
  })

  it('a garage door only shows how far it is, and asks before it moves', async () => {
    draw(garage(101), TALL)
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.getByRole('meter', { name: 'How far open' })).toBeTruthy()
    fireEvent.click(button('Open'))
    const dialog = await screen.findByRole('dialog')
    settlePrompt()
    expect(hub.run).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(runs()).toEqual([['open', undefined]]))
  })
})

describe('a thermostat', () => {
  it('colours only the stretch to go, and is changed by its buttons, not by the dial', async () => {
    vi.useFakeTimers()
    try {
      const { container } = draw(thermostat(101, 'heating'), TALL)
      const dial = screen.getByRole('meter', { name: 'Target temperature' })
      expect(within(dial.parentElement ?? dial).getByText('21°')).toBeTruthy()
      expect(screen.getByText('now 19.5°')).toBeTruthy()
      expect(container.querySelectorAll('[data-band="filled"]')).toHaveLength(1)
      fireEvent.pointerDown(dial, { pointerId: 1, clientX: 10, clientY: 10 })
      fireEvent.pointerUp(dial, { pointerId: 1 })
      fireEvent.click(button('More'))
      fireEvent.click(button('More'))
      expect(screen.getByText('22°')).toBeTruthy()
      await act(async () => void (await vi.advanceTimersByTimeAsync(500)))
      expect(runs()).toEqual([['setSetpoint', 22]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('is a full icon while it works, an outline while it waits, and can be turned on when off', () => {
    const { container, now } = draw(thermostat(101, 'heating'), TALL)
    const look = () => container.querySelector('[data-look]')?.getAttribute('data-look')
    expect(look()).toBe('lit')
    now(thermostat(101, 'waiting'))
    expect(look()).toBe('plain')
    expect(container.querySelector('[data-band="filled"]')).toBeNull()
    now(thermostat(101, 'off'))
    expect(container.querySelector('[data-band]')).toBeNull()
    expect(button('Turn on')).toBeTruthy()
  })

  it('is turned off and has its modes also where it is narrow, in one row', async () => {
    draw(thermostat(101, 'heating'), TALL)
    expect(screen.queryByRole('button', { name: 'Cool' })).toBeNull()
    fireEvent.click(button('Mode: Heat'))
    fireEvent.click(await screen.findByText('Cool'))
    await waitFor(() => expect(runs()).toEqual([['setMode', 'cool']]))
    await waitFor(() => expect(button('Turn off').disabled).toBe(false))
    fireEvent.click(button('Turn off'))
    await waitFor(() => expect(runs()[1]).toEqual(['turnOff', undefined]))
  })

  it('has a button for each mode where it is wide: the current one cannot be pressed', async () => {
    draw(thermostat(101, 'heating'), WIDE)
    expect(button('Heat').disabled).toBe(true)
    expect(button('Heat').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Cool'))
    await waitFor(() => expect(runs()).toEqual([['setMode', 'cool']]))
  })
})

describe('a fan', () => {
  it('has a step for each of its speeds, once they are known', async () => {
    hub.detail.mockResolvedValue({ unchanged: false, revision: 'r', detail: fanDetail(101) })
    const { container } = draw(fanOn(101), TALL)
    await waitFor(() => expect(container.querySelectorAll('[data-segment]')).toHaveLength(3))
    expect(container.querySelectorAll('[data-segment="lit"]')).toHaveLength(2)
    // The lowest of the three.
    tapBar('Speed', 50, 190)
    await waitFor(() => expect(hub.run).toHaveBeenCalled())
    expect(hub.run.mock.calls[0]?.[0]).toMatchObject({ action: 'setSpeed' })
    expect(hub.run.mock.calls[0]?.[0].value).toBeCloseTo(33.33, 1)
    fireEvent.click(button('Direction'))
    await waitFor(() =>
      expect(hub.runControl.mock.calls[0]?.[0]).toMatchObject({
        controlId: 'fan.direction',
        value: 'reverse',
      }),
    )
  })

  it('oscillates, or stops: where nobody knows, both can be asked', async () => {
    const { now } = draw(fanOn(101), TALL)
    expect(button('Oscillate').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Oscillate'))
    await waitFor(() =>
      expect(hub.runControl.mock.calls[0]?.[0]).toMatchObject({
        controlId: 'fan.oscillating',
        value: 'off',
      }),
    )
    now({
      ...fanOn(101),
      rowActions: fanOn(101).rowActions?.map((unit) => ({
        ...unit,
        parts: unit.parts.map((part) => (part.type === 'toggle' ? { ...part, on: null } : part)),
      })),
    })
    expect(button('Oscillate').getAttribute('aria-pressed')).toBeNull()
    expect(button('Stop oscillating')).toBeTruthy()
  })

  it('has no direction when the device has none', async () => {
    draw(fanOn(101), TALL)
    await waitFor(() => expect(hub.detail).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Direction' })).toBeNull()
  })
})

describe('a player', () => {
  it('shows what it plays, and the state again when the picture cannot be read', async () => {
    hub.player.mockResolvedValue(PLAYER_STATUS)
    const { container } = draw(playerPlaying(101, 'Kitchen'), PLAYER)
    expect(await screen.findByText('Evening song')).toBeTruthy()
    expect(screen.getByText('The Artist · Kitchen')).toBeTruthy()
    const cover = container.querySelector('img')
    if (!cover) throw new Error('no cover')
    fireEvent.error(cover)
    expect(container.querySelector('img')).toBeNull()
  })

  it('sends its keys and its volume', async () => {
    draw(playerPlaying(101, 'Kitchen'), PLAYER)
    fireEvent.click(button('Pause'))
    await waitFor(() => expect(runs()).toEqual([['pause', undefined]]))
    await waitFor(() => expect(button('Next').disabled).toBe(false))
    fireEvent.click(button('Next'))
    await waitFor(() =>
      expect(hub.runControl.mock.calls[0]?.[0]).toMatchObject({ controlId: 'playback.next' }),
    )
    tapBar('Volume')
    await waitFor(() => expect(runs()[1]).toEqual(['setLevel', 50]))
  })

  it('shows the next title when the device changes', async () => {
    hub.player.mockResolvedValue(PLAYER_STATUS)
    draw(playerPlaying(101, 'Kitchen'), PLAYER)
    await screen.findByText('Evening song')
    const currentMedia = { ...PLAYER_STATUS.currentMedia, title: 'Morning song' }
    hub.player.mockResolvedValue({ ...PLAYER_STATUS, currentMedia })
    const event = { data: { deviceId: 101 }, source: { type: 'device', id: 101 } }
    act(() => [...changed].at(-1)?.(event))
    expect(await screen.findByText('Morning song', {}, { timeout: 2_000 })).toBeTruthy()
  })

  it('tells "nothing plays" from what is not known yet, refused, or not read', async () => {
    const { container } = draw(playerPlaying(101, 'Kitchen'), PLAYER)
    const busy = () => container.querySelector('[aria-busy="true"]')
    const line = () => container.textContent
    // Nothing reported: the player as it is.
    await waitFor(() => expect(busy()).toBeNull())
    expect(line()).toContain('Running')
    expect(line()).not.toContain('Not available')
    cleanup()
    hub.player.mockReturnValue(new Promise(() => undefined))
    const pending = draw(playerPlaying(101, 'Kitchen'), PLAYER).container
    expect(pending.querySelector('[aria-busy="true"]')).toBeTruthy()
    cleanup()
    hub.player.mockRejectedValue(forbidden())
    draw(playerPlaying(101, 'Kitchen'), PLAYER)
    expect(await screen.findByText('Not available')).toBeTruthy()
    cleanup()
    hub.player.mockRejectedValue(new Error('no answer'))
    draw(playerPlaying(101, 'Kitchen'), PLAYER)
    const again = await screen.findByRole('button', { name: /try again/i })
    hub.player.mockResolvedValue(PLAYER_STATUS)
    fireEvent.click(again)
    expect(await screen.findByText('Evening song')).toBeTruthy()
  })

  it('is muted the other way, and both ways where nobody knows how it is', async () => {
    const muted = () =>
      hub.runControl.mock.calls.map(([{ controlId, value }]) => [controlId, value])
    draw(playerWithMute(101, true), PLAYER)
    expect(button('Mute').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Mute'))
    await waitFor(() => expect(muted()).toEqual([['volume.mute', 'off']]))
    cleanup()
    draw(playerWithMute(101, false), PLAYER)
    fireEvent.click(button('Mute'))
    await waitFor(() => expect(muted()[1]).toEqual(['volume.mute', 'on']))
    cleanup()
    draw(playerWithMute(101, null), PLAYER)
    expect(button('Mute').getAttribute('aria-pressed')).toBeNull()
    fireEvent.click(button('Unmute'))
    await waitFor(() => expect(muted()[2]).toEqual(['volume.mute', 'off']))
    await waitFor(() => expect(button('Mute').disabled).toBe(false))
    fireEvent.click(button('Mute'))
    await waitFor(() => expect(muted()[3]).toEqual(['volume.mute', 'on']))
  })

  it('has its remote, also when it is off', () => {
    draw(playerPlaying(101), PLAYER)
    expect(button('Remote control')).toBeTruthy()
    cleanup()
    draw(playerOff(101), PLAYER)
    expect(button('Remote control')).toBeTruthy()
  })

  it('has no volume bar when the hub does not offer the volume', () => {
    const { rowActions, ...rest } = playerPlaying(101)
    const secondary = [{ type: 'level' as const, value: 30, step: 1, unit: '%' as const }]
    draw({ ...rest, secondary, rowActions: rowActions?.slice(1) }, PLAYER)
    expect(screen.queryByRole('slider')).toBeNull()
    expect(button('Pause')).toBeTruthy()
  })

  it('a camera of this size is not a player', () => {
    draw(camera(101), PLAYER)
    expect(hub.player).not.toHaveBeenCalled()
    expect(screen.getByText('Online')).toBeTruthy()
  })

  it('can be turned on when it is off, without a volume', () => {
    draw(playerOff(101), PLAYER)
    expect(button('Turn on')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.getByText('Off')).toBeTruthy()
  })
})

describe('a lock and a vacuum', () => {
  it('a lock spells out what it does, and asks', async () => {
    draw(lockLocked(101), SQUARE)
    expect(button('Unlock').textContent).toBe('Unlock')
    fireEvent.click(button('Unlock'))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('a vacuum pauses and goes home at once', async () => {
    draw(vacuum(101), SQUARE)
    expect(button('Pause').className).toContain('bg-info-fill')
    fireEvent.click(button('Dock'))
    await waitFor(() => expect(runs()).toEqual([['dock', undefined]]))
  })
})

describe('an alarm', () => {
  it('shows every mode it has: the current one lit, the ones it refuses now not to press', async () => {
    hub.alarm.mockResolvedValue(ALARM_STATUS)
    draw(alarmHome(101), WIDE)
    await screen.findByRole('button', { name: 'Home' })
    expect(button('Home').getAttribute('aria-pressed')).toBe('true')
    expect(button('Home').disabled).toBe(true)
    expect(button('Home').className).toContain('bg-success-fill')
    expect(button('Night').disabled).toBe(true)
    expect(button('Away').disabled).toBe(true)
    fireEvent.click(button('Disarmed'))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('is in the mode the panel says, not the one the tile has a word for', async () => {
    hub.alarm.mockResolvedValue(VACATION_STATUS)
    draw(alarmVacation(101), WIDE)
    const vacation = await screen.findByRole('button', { name: 'Vacation' })
    expect(vacation.getAttribute('aria-pressed')).toBe('true')
    expect(button('Away').getAttribute('aria-pressed')).not.toBe('true')
    expect(document.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1)
  })

  it('goes to the mode it is on its way to', async () => {
    hub.alarm.mockResolvedValue({ ...ALARM_STATUS, state: 'pending', targetMode: 'night' })
    draw(alarmHome(101), WIDE)
    expect(
      (await screen.findByRole('button', { name: 'Night' })).getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('lights no mode it was not told, and says why; it can still be disarmed', async () => {
    hub.alarm.mockReturnValue(new Promise(() => undefined))
    const { container } = draw(alarmHome(101), WIDE)
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull()
    expect(button('Disarmed').disabled).toBe(false)
    cleanup()
    hub.alarm.mockRejectedValue(forbidden())
    draw(alarmHome(101), WIDE)
    expect(await screen.findByText('Not available')).toBeTruthy()
    expect(button('Disarmed').disabled).toBe(false)
    cleanup()
    hub.alarm.mockRejectedValue(new Error('no answer'))
    draw(alarmHome(101), WIDE)
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy()
    cleanup()
    // Nothing reported: only what the tile itself offers.
    hub.alarm.mockResolvedValue(null)
    const none = draw(alarmHome(101), WIDE).container
    await waitFor(() => expect(none.querySelector('[aria-busy="true"]')).toBeNull())
    expect(none.textContent).not.toContain('Not available')
  })

  it('never takes away the way out when what it read is behind the tile', async () => {
    // Read before somebody armed it, and not read again since.
    hub.alarm.mockResolvedValue({ ...ALARM_STATUS, state: 'disarmed', targetMode: null })
    const { container } = draw(alarmHome(101), WIDE)
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull())
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull()
    expect(button('Disarmed').disabled).toBe(false)
    fireEvent.click(button('Disarmed'))
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('one that wants a code is the tile it was: its card asks for the code', () => {
    draw(alarmWithCode(101), WIDE)
    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull()
    expect(button('Arm away').disabled).toBe(false)
    expect(hub.alarm).not.toHaveBeenCalled()
  })

  it('arms from disarmed, once it asked', async () => {
    hub.alarm.mockResolvedValue({ ...ALARM_STATUS, state: 'disarmed' })
    draw(alarmOff(101), WIDE)
    await waitFor(() => expect(button('Disarmed').getAttribute('aria-pressed')).toBe('true'))
    expect(button('Disarmed').disabled).toBe(true)
    fireEvent.click(button('Night'))
    const question = await screen.findByRole('dialog')
    settlePrompt()
    expect(runs()).toEqual([])
    fireEvent.click(within(question).getByRole('button', { name: 'Arm night' }))
    await waitFor(() => expect(runs()).toEqual([['armNight', undefined]]))
  })
})

/** The hub may name the question on the main action alone: the row of the same action asks it too. */
const askedByPrimary = (shown: DeviceTile): DeviceTile => ({
  ...shown,
  rowActions: shown.rowActions?.map((unit) => ({
    ...unit,
    parts: unit.parts.map((part) => (part.type === 'action' ? { ...part, confirm: null } : part)),
  })),
})

describe.each([
  { what: 'a lock', shown: lockLocked(101), size: SQUARE, press: 'Unlock', action: 'unlock' },
  { what: 'a garage', shown: garage(101), size: TALL, press: 'Open', action: 'open' },
  { what: 'a siren', shown: siren(101), size: SQUARE, press: 'Sound', action: 'sound' },
  { what: 'an alarm', shown: alarmHome(101), size: WIDE, press: 'Disarmed', action: 'disarm' },
])('$what', ({ shown, size, press, action }) => {
  it.each([
    ['as the hub sends it', shown],
    ['when only its main action names the question', askedByPrimary(shown)],
  ])('asks before it runs, %s', async (_, one) => {
    draw(one, size)
    fireEvent.click(button(press))
    const dialog = await screen.findByRole('dialog')
    settlePrompt()
    expect(hub.run).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getAllByRole('button').at(-1) ?? dialog)
    await waitFor(() => expect(runs()).toEqual([[action, undefined]]))
  })
})

describe('a container, drawn as its main child', () => {
  const inside = (child: DeviceTile): DeviceTile => ({
    ...child,
    choiceFrom: 101,
    ref: { kind: 'device', deviceId: 205 },
  })

  it('has the colours of the child, and sends them to it', async () => {
    hub.detail.mockImplementation(async ({ deviceId }: { readonly deviceId: number }) => ({
      unchanged: false,
      revision: 'r',
      detail: deviceId === 205 ? colourDetail(205) : { ...colourDetail(101), rows: [] },
    }))
    draw(inside(dimmerOn(205)), TALL)
    tapBar('Level')
    await waitFor(() =>
      expect(hub.run.mock.calls[0]?.[0]).toMatchObject({
        deviceId: 205,
        ref: { deviceId: 205 },
        choiceFrom: 101,
        value: 50,
      }),
    )
    const colour = await screen.findByRole<HTMLButtonElement>('button', { name: 'Colour' })
    await waitFor(() => expect(colour.disabled).toBe(false))
    fireEvent.click(colour)
    fireEvent.click(await screen.findByText('Red'))
    await waitFor(() =>
      expect(hub.runControl.mock.calls[0]?.[0]).toMatchObject({
        deviceId: 205,
        choiceFrom: 101,
        controlId: 'color.red',
      }),
    )
  })

  it('has the modes the panel inside reported, and what the player inside plays', async () => {
    const ofChild =
      (status: object) =>
      async ({ deviceId }: { readonly deviceId: number }) =>
        deviceId === 205 ? status : null
    hub.alarm.mockImplementation(ofChild(ALARM_STATUS))
    hub.player.mockImplementation(ofChild(PLAYER_STATUS))
    draw(inside(alarmHome(205)), WIDE)
    expect(await screen.findByRole('button', { name: 'Away' })).toBeTruthy()
    cleanup()
    draw(inside(playerPlaying(205, 'Kitchen')), PLAYER)
    expect(await screen.findByText('Evening song')).toBeTruthy()
  })
})

it('without room for its large control, a device is the tile it was', () => {
  draw(dimmerOn(101), { w: 2, h: 1 })
  expect(screen.queryByRole('slider')).toBeNull()
  expect(button('Turn off')).toBeTruthy()
})
