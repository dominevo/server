/**
 * A player in the remote style on the web page (planning#1697): the keys its size has room for, of
 * those its layout has; a tap sends one, a key held is held by the hub, and any other device in this
 * style is drawn as one without a style.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import type * as UiLibraryModule from '@dominevo/ui-library'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { at, pos, widget } from '../../__fixtures__/documents'
import { personClient } from '../../__fixtures__/person-client'
import { lampOff, playerPlaying } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { GridSize } from '../../model/layout'
import { tilesFrom } from './room-host'
import { openAt } from './view-host'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  send: vi.fn(),
  holdStart: vi.fn(),
  holdRenew: vi.fn(),
  holdStop: vi.fn(),
  layout: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof UiLibraryModule>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const ROLES = [
  'power',
  'home',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
  'up',
  'down',
  'left',
  'right',
  'ok',
]
const tv = (over: Partial<DeviceTile> = {}): DeviceTile => ({
  ...playerPlaying(1, 'TV'),
  remote: true,
  ...over,
})

let tiles: readonly DeviceTile[] = []
let placed: readonly string[] = ROLES

const remote = (over: Partial<DashboardWidget> = {}): DashboardWidget => ({
  ...widget('tileteve', 'device-tile', [1]),
  look: { style: 'remote' },
  ...over,
})

async function openPage(cells: GridSize, shown: DashboardWidget = remote()): Promise<void> {
  const content: DashboardContent = {
    title: 'Our home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [{ id: 'section1', title: 'One', widgets: [shown] }],
        layouts: {
          desktop: { sections: [pos('section1', 0, 0, 12, at(shown.id, 0, 0, cells.w, cells.h))] },
        },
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

const keyNames = (): readonly string[] =>
  [...document.querySelectorAll('[data-remote-key]')].map(
    (one) => one.getAttribute('data-remote-key') ?? '',
  )
const key = (role: string): Promise<HTMLElement> =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-remote-key="${role}"]`)
    if (!found) throw new Error(`no key ${role}`)
    return found
  })

beforeEach(() => {
  tiles = [tv(), lampOff(2, 'Sofa')]
  placed = ROLES
  hub.send.mockReset().mockResolvedValue({ status: 'sent', sends: 1 })
  hub.holdStart
    .mockReset()
    .mockResolvedValue({ status: 'started', holdId: 'hold1', leaseMs: 3000, periodMs: 200 })
  hub.holdRenew.mockReset().mockResolvedValue({ active: true })
  hub.holdStop.mockReset().mockResolvedValue({ stopped: true })
  hub.layout
    .mockReset()
    .mockImplementation(() =>
      Promise.resolve({ buttons: placed.map((role) => ({ id: role, role })) }),
    )
  hub.client.current = personClient({
    'deviceTiles.getTiles': tilesFrom(() => tiles),
    'deviceTiles.getDetail': () => new Promise(() => undefined),
    'mediaPlayer.getStatus': () => new Promise(() => undefined),
    'remote.getLayout': hub.layout,
    'mediaPlayerCommands.describe': () =>
      Promise.resolve({
        roles: ROLES.map((role) => ({ role, resolution: role === 'home' ? 'absent' : 'bound' })),
      }),
    'remote.sendCommand': hub.send,
    'remote.holdStart': hub.holdStart,
    'remote.holdRenew': hub.holdRenew,
    'remote.holdStop': hub.holdStop,
  }).client
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('the keys a size has room for', () => {
  it('draws no key in one cell', async () => {
    await openPage({ w: 1, h: 1 })
    await screen.findByText('TV')
    expect(keyNames()).toEqual([])
    expect(hub.layout).not.toHaveBeenCalled()
  })

  it('draws the power key in two cells', async () => {
    await openPage({ w: 2, h: 1 })
    await key('power')
    expect(keyNames()).toEqual(['power'])
  })

  it('draws the volume and the power in a row of four', async () => {
    await openPage({ w: 4, h: 1 })
    await key('power')
    expect(keyNames()).toEqual(['volume_down', 'volume_up', 'power'])
  })

  it('draws two rockers in two by two', async () => {
    await openPage({ w: 2, h: 2 })
    await key('volume_up')
    expect([...keyNames()].sort()).toEqual([
      'channel_down',
      'channel_up',
      'volume_down',
      'volume_up',
    ])
  })

  it('draws the arrows with the rest in four by two, without a key the device does not answer', async () => {
    await openPage({ w: 4, h: 2 })
    await key('ok')
    expect(keyNames()).toHaveLength(ROLES.length - 1)
    expect(keyNames()).not.toContain('home')
    expect(screen.getByRole('button', { name: 'TV: Volume up' })).toBeTruthy()
  })

  it('draws only the keys the layout has', async () => {
    placed = ['volume_up', 'power']
    await openPage({ w: 4, h: 1 })
    await key('power')
    expect(keyNames()).toEqual(['volume_up', 'power'])
  })

  it('keeps a rocker no taller than its ends are apart', async () => {
    await openPage({ w: 2, h: 2 })
    const rocker = (await key('volume_up')).closest('[data-rocker]')
    expect(rocker?.className).toContain('max-h-37')
  })
})

describe('who has the style', () => {
  it('draws a device that is no player as one without a style', async () => {
    await openPage({ w: 4, h: 1 }, remote({ devices: [2] }))
    await screen.findByText('Sofa')
    expect(keyNames()).toEqual([])
    expect(hub.layout).not.toHaveBeenCalled()
  })

  it('draws a player without a remote as one without a style', async () => {
    const { remote: _has, ...plain } = tv()
    tiles = [plain]
    await openPage({ w: 4, h: 1 })
    await screen.findByText('TV')
    expect(keyNames()).toEqual([])
    expect(hub.layout).not.toHaveBeenCalled()
  })
})

describe('a press', () => {
  it('sends the key once on a tap', async () => {
    await openPage({ w: 4, h: 1 })
    fireEvent.click(await key('volume_up'))
    await waitFor(() => expect(hub.send).toHaveBeenCalledTimes(1))
    expect(hub.send.mock.calls[0]?.[0]).toEqual({ deviceId: 1, role: 'volume_up', repeat: 1 })
  })

  it('says why a key was refused', async () => {
    hub.send.mockResolvedValue({ status: 'refused', reason: 'no-transmitter' })
    await openPage({ w: 4, h: 1 })
    fireEvent.click(await key('power'))
    const told = await screen.findByText(/transmitter/)
    expect(told.getAttribute('role')).toBe('status')
  })

  it('holds a key that repeats, and ends the hold when it is let go, without one more press', async () => {
    await openPage({ w: 4, h: 1 })
    const up = await key('volume_up')
    vi.useFakeTimers()
    fireEvent.pointerDown(up, { button: 0 })
    await act(() => vi.advanceTimersByTimeAsync(450))
    expect(hub.holdStart).toHaveBeenCalledTimes(1)
    expect(hub.holdStart.mock.calls[0]?.[0]).toEqual({ deviceId: 1, role: 'volume_up' })
    fireEvent.pointerUp(up)
    fireEvent.click(up)
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(hub.holdStop.mock.calls[0]?.[0]).toEqual({ holdId: 'hold1' })
    expect(hub.send).not.toHaveBeenCalled()
  })

  it('never holds the power key', async () => {
    await openPage({ w: 4, h: 1 })
    const power = await key('power')
    vi.useFakeTimers()
    fireEvent.pointerDown(power, { button: 0 })
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(hub.holdStart).not.toHaveBeenCalled()
  })

  it('ends a hold when the press is cancelled', async () => {
    await openPage({ w: 4, h: 1 })
    const up = await key('volume_up')
    vi.useFakeTimers()
    fireEvent.pointerDown(up, { button: 0 })
    await act(() => vi.advanceTimersByTimeAsync(450))
    fireEvent.pointerCancel(up)
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(hub.holdStop.mock.calls[0]?.[0]).toEqual({ holdId: 'hold1' })
  })

  it('lets go of a finger it was given, so that one that slides off the key ends the hold', async () => {
    await openPage({ w: 4, h: 1 })
    const up = await key('volume_up')
    // A finger is tied to what it touched first, and so never leaves it.
    const released = vi.fn()
    Object.assign(up, { hasPointerCapture: () => true, releasePointerCapture: released })
    vi.useFakeTimers()
    fireEvent.pointerDown(up, { button: 0, pointerId: 7 })
    expect(released).toHaveBeenCalledWith(7)
    await act(() => vi.advanceTimersByTimeAsync(450))
    fireEvent.pointerLeave(up)
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(hub.holdStop.mock.calls[0]?.[0]).toEqual({ holdId: 'hold1' })
  })
})

describe('a player nobody can vouch for', () => {
  const live = (): readonly string[] =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-remote-key]')]
      .filter((one) => !one.disabled)
      .map((one) => one.getAttribute('data-remote-key') ?? '')

  it.each(['unknown', 'offline'])('keeps only its power live while it is %s', async (state) => {
    tiles = [tv({ state })]
    await openPage({ w: 4, h: 1 })
    await key('power')
    expect(keyNames()).toEqual(['volume_down', 'volume_up', 'power'])
    expect(live()).toEqual(['power'])
    fireEvent.click(await key('volume_up'))
    fireEvent.click(await key('power'))
    await waitFor(() => expect(hub.send).toHaveBeenCalledTimes(1))
    expect(hub.send.mock.calls[0]?.[0]).toMatchObject({ role: 'power' })
  })

  it('rests every key where the hub offers no power, and is plain when it is away', async () => {
    placed = ROLES.filter((role) => role !== 'power')
    tiles = [tv({ state: 'unknown' })]
    await openPage({ w: 4, h: 1 })
    await key('volume_up')
    expect(live()).toEqual([])
    cleanup()
    tiles = [tv({ state: 'offline' })]
    await openPage({ w: 4, h: 1 })
    await waitFor(() => expect(hub.layout).toHaveBeenCalledTimes(2))
    await act(async () => void (await Promise.resolve()))
    expect(keyNames()).toEqual([])
  })
})
