// @vitest-environment jsdom
/**
 * The remote style of a player's widget: quick keys on the tile, the whole remote one tap away. A
 * key never opens the sheet, a held one ends with the finger or the page, and nothing is sent from a
 * tile whose values are old.
 */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailOf } from '../../dashboards/__fixtures__/details'
import { lockLocked, playerPlaying } from '../../dashboards/__fixtures__/tiles'
import { button, dialog, open, pause } from './command-screen'
import { change, commandError, host, resetHost } from './host-stubs/viewer-kit'
import { againWidget, type Cells, deviceWidget, type PageHub, servePage } from './page-hub'

const ROLES = [
  'power',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
  'up',
  'down',
  'left',
  'right',
  'ok',
  'home',
]
const SIZES = {
  one: { w: 1, h: 1 },
  power: { w: 2, h: 1 },
  row: { w: 4, h: 1 },
  rockers: { w: 2, h: 2 },
  pad: { w: 4, h: 2 },
} as const
const LEASE_MS = 90
/** Longer than a press must last to be a hold. */
const HELD_MS = 500

const tv = (over: Partial<DeviceTile> = {}): DeviceTile => ({ ...playerPlaying(1, 'TV'), ...over })
const styled = (id: number) => ({ ...deviceWidget(id), look: { style: 'remote' } })

interface Served {
  readonly hub: PageHub
}

function serve(
  cells: Cells,
  {
    tile = tv(),
    layout = ROLES,
    bound = layout,
  }: { tile?: DeviceTile; layout?: readonly string[]; bound?: readonly string[] } = {},
): Served {
  const hub = servePage([tile], [styled(1)], cells)
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: detailOf(tile),
  }))
  host.answers.set('remote.getLayout', () => ({
    columns: 4,
    rows: 8,
    buttons: layout.map((role, i) => ({ id: `b${i}`, role })),
  }))
  host.answers.set('mediaPlayerCommands.describe', () => ({
    roles: bound.map((role) => ({ role, resolution: 'native' })),
    power: 'toggle',
    sources: [],
  }))
  host.commands.set('remote.sendCommand', () => ({ status: 'sent', sends: 1 }))
  host.commands.set('remote.holdStart', () => ({
    status: 'started',
    holdId: 'h1',
    leaseMs: LEASE_MS,
    periodMs: 100,
  }))
  host.commands.set('remote.holdRenew', () => ({ active: true }))
  host.commands.set('remote.holdStop', () => ({ stopped: true }))
  return { hub }
}

const key = (label: string): HTMLElement | null =>
  screen.queryByRole('button', { name: `TV: ${label}` })
const found = (label: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: `TV: ${label}` }, { timeout: 3_000 })
const keys = (): string[] =>
  screen
    .queryAllByRole('button')
    .map((one) => one.getAttribute('aria-label') ?? '')
    .filter((name) => name.startsWith('TV: '))
    .map((name) => name.slice(4))
    .toSorted()
const paths = (): string[] => host.sent.map((one) => one.path)
const count = (path: string): number => paths().filter((one) => one === path).length
const down = async (label: string): Promise<HTMLElement> => {
  const element = await found(label)
  fireEvent.pointerDown(element)
  return element
}
const later = async (next: Parameters<typeof change>[0]): Promise<void> => {
  await act(async () => change(next))
}
/** A hold that has ended renews nothing more. */
async function stopped(): Promise<void> {
  expect(count('remote.holdStop')).toBe(1)
  const renewed = count('remote.holdRenew')
  await pause(LEASE_MS * 2)
  expect(count('remote.holdRenew')).toBe(renewed)
}

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the keys on the tile', () => {
  it('are those of its size', async () => {
    const of = {
      one: [],
      power: ['Power'],
      row: ['Power', 'Volume down', 'Volume up'],
      rockers: ['Channel down', 'Channel up', 'Volume down', 'Volume up'],
      pad: [
        'Channel down',
        'Channel up',
        'Down',
        'Home',
        'Left',
        'OK',
        'Power',
        'Right',
        'Up',
        'Volume down',
        'Volume up',
      ],
    }
    for (const [name, cells] of Object.entries(SIZES)) {
      serve(cells)
      open()
      await button('TV')
      await pause(40)
      expect(keys(), name).toEqual(of[name as keyof typeof of])
      cleanup()
      resetHost()
    }
  })

  it('are only those the layout has and the device answers', async () => {
    serve(SIZES.pad, { layout: ['volume_up', 'ok', 'home'], bound: ['volume_up', 'ok'] })
    open()
    await found('OK')
    expect(keys()).toEqual(['OK', 'Volume up'])
    expect(screen.queryByText('CH')).toBeNull()
    expect(screen.getByText('VOL')).toBeTruthy()
  })

  it('are not there for a player without a remote, or one only looked at', async () => {
    const { remote: _, ...plain } = tv()
    for (const one of [plain, tv({ primaryGated: true, primary: null, rowActions: [] })]) {
      serve(SIZES.pad, { tile: one })
      open()
      await button('TV')
      await pause(40)
      expect(keys()).toEqual([])
      expect(host.calls).not.toContain('remote.getLayout')
      cleanup()
      resetHost()
    }
  })

  it('leave the simple tile of that size where the remote has no key for it', async () => {
    // A remote that only has keys this size does not draw: the tile was a large empty box.
    serve(SIZES.rockers, { layout: ['power', 'home'] })
    host.commands.set('deviceTiles.run', () => ({ status: 'ok', tile: null, pending: false }))
    open()
    await waitFor(() => expect(host.calls).toContain('remote.getLayout'))
    await pause(40)
    expect(keys()).toEqual([])
    expect(screen.queryByTestId('rockers')).toBeNull()
    // The simple tile does what the device does at a press; the remote-style one opened the remote.
    fireEvent.click(await button('TV'))
    await waitFor(() => expect(host.attempts).toEqual(['deviceTiles.run']))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('are read once for a tile, and the whole remote is not on the page', async () => {
    serve(SIZES.pad)
    open()
    await found('Up')
    await pause(100)
    expect(host.calls.filter((one) => one === 'remote.getLayout')).toHaveLength(1)
    expect(screen.queryByTestId('remote-pad-1')).toBeNull()
  })

  it('are said in Italian', async () => {
    host.language = 'it'
    serve(SIZES.row)
    open()
    await found('Volume su')
    expect(key('Accensione')).toBeTruthy()
  })
})

describe('a tap', () => {
  it('on the name opens the whole remote and sends nothing', async () => {
    for (const cells of [SIZES.one, SIZES.row, SIZES.pad]) {
      serve(cells)
      open()
      fireEvent.click(await button('TV'))
      await screen.findByRole('dialog', { name: 'TV' }, { timeout: 3_000 })
      expect(await screen.findByTestId('remote-pad-1')).toBeTruthy()
      expect(host.attempts).toEqual([])
      cleanup()
      resetHost()
    }
  })

  it('on a key sends that role once and never opens the sheet', async () => {
    serve(SIZES.pad)
    open()
    const up = await found('Volume up')
    fireEvent.pointerDown(up)
    fireEvent.pointerUp(up)
    fireEvent.click(up)
    fireEvent.contextMenu(up)
    await pause(HELD_MS)
    expect(host.sent.map((one) => [one.path, one.input])).toEqual([
      ['remote.sendCommand', { deviceId: 1, role: 'volume_up', repeat: 1 }],
    ])
    expect(dialog()).toBeNull()
  })

  it('that is refused says so on the page', async () => {
    serve(SIZES.row)
    host.commands.set('remote.sendCommand', () => ({ status: 'refused', reason: 'action-failed' }))
    open()
    fireEvent.click(await found('Volume up'))
    await screen.findByText('TV: Volume up')
    expect(screen.getByTestId('mark-failed')).toBeTruthy()
    expect(dialog()).toBeNull()
  })

  it('that never left says so, and the next one that lands takes the line away', async () => {
    serve(SIZES.row)
    host.commands.set('remote.sendCommand', () => {
      throw commandError('not-sent')
    })
    open()
    fireEvent.click(await found('Volume up'))
    await screen.findByText('TV: Volume up')
    host.commands.set('remote.sendCommand', () => ({ status: 'sent', sends: 1 }))
    fireEvent.click(await found('Volume up'))
    await pause(40)
    expect(screen.queryByTestId('command-note')).toBeNull()
  })
})

describe('a key held', () => {
  it('starts a hold, renews it and ends it when the finger lifts', async () => {
    serve(SIZES.pad)
    open()
    const up = await down('Up')
    await pause(HELD_MS)
    expect(count('remote.holdStart')).toBe(1)
    expect(count('remote.holdRenew')).toBeGreaterThan(1)
    fireEvent.pointerUp(up)
    fireEvent.click(up)
    await pause(40)
    await stopped()
    expect(count('remote.sendCommand')).toBe(0)
  })

  it('ends when the finger leaves the key', async () => {
    serve(SIZES.pad)
    open()
    const up = await down('Up')
    await pause(HELD_MS)
    fireEvent.pointerLeave(up)
    await pause(40)
    await stopped()
  })

  it('ends when the page goes', async () => {
    const { hub } = serve(SIZES.pad)
    hub.more = [againWidget(1)]
    hub.widgets = [...hub.widgets]
    open()
    await down('Up')
    await pause(HELD_MS)
    fireEvent.click(await screen.findByRole('tab', { name: 'Upstairs' }))
    await pause(40)
    await stopped()
  })

  it('ends under a question, when nobody looks and when the hub is lost', async () => {
    for (const gone of [{ frameActive: false }, { status: 'connecting' as const }]) {
      serve(SIZES.pad)
      open()
      await down('Up')
      await pause(HELD_MS)
      await later(gone)
      await pause(40)
      // With the hub gone the stop is tried and cannot leave: the lease ends the hold there.
      const stops = host.attempts.filter((path) => path === 'remote.holdStop')
      expect(stops, JSON.stringify(gone)).toHaveLength(1)
      const renewed = count('remote.holdRenew')
      await pause(LEASE_MS * 2)
      expect(count('remote.holdRenew')).toBe(renewed)
      cleanup()
      resetHost()
    }
    const { hub } = serve(SIZES.pad)
    hub.tiles.set(2, lockLocked(2, 'Front door'))
    hub.widgets = [...hub.widgets, deviceWidget(2)]
    open()
    await down('Up')
    await pause(HELD_MS)
    fireEvent.click(await button('Front door'))
    await screen.findByRole('dialog', { name: 'Unlock Front door?' })
    await pause(40)
    await stopped()
  })

  it('that the hub refuses says so and renews nothing', async () => {
    serve(SIZES.pad)
    host.commands.set('remote.holdStart', () => ({ status: 'refused', reason: 'unbound-role' }))
    open()
    await down('Up')
    await pause(HELD_MS)
    await screen.findByText('TV: Up')
    expect(count('remote.holdRenew')).toBe(0)
  })

  it('that the hub ended is said', async () => {
    serve(SIZES.pad)
    host.commands.set('remote.holdRenew', () => ({ active: false }))
    open()
    await down('Up')
    await pause(HELD_MS)
    await screen.findByText('TV: Up')
  })

  it('of a key that does not repeat is one send at the lift', async () => {
    serve(SIZES.pad)
    open()
    const ok = await down('OK')
    await pause(HELD_MS)
    fireEvent.pointerUp(ok)
    fireEvent.click(ok)
    await pause(40)
    expect(paths()).toEqual(['remote.sendCommand'])
  })
})

describe('keys that cannot send', () => {
  const inert = async (): Promise<void> => {
    const up = await found('Volume up')
    fireEvent.pointerDown(up)
    fireEvent.click(up)
    await pause(HELD_MS)
    expect((up as HTMLButtonElement).disabled).toBe(true)
    expect(host.attempts).toEqual([])
  }
  const allInert = async (): Promise<void> => {
    await inert()
    expect(((await found('Power')) as HTMLButtonElement).disabled).toBe(true)
  }

  it.each([
    'offline',
    'unknown',
  ])('are inert, but for its power, for a player that is %s', async (state) => {
    serve(SIZES.row, { tile: tv({ state }) })
    open()
    await inert()
    const power = await found('Power')
    expect((power as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(power)
    await pause()
    expect(host.sent.map((one) => one.input)).toEqual([{ deviceId: 1, role: 'power', repeat: 1 }])
  })

  it('are all inert for such a player where the hub offers no power', async () => {
    serve(SIZES.row, {
      tile: tv({ state: 'unknown' }),
      layout: ROLES.filter((role) => role !== 'power'),
    })
    open()
    await inert()
  })

  it('are inert when the values are old', async () => {
    serve(SIZES.row)
    open()
    await found('Volume up')
    await later({ status: 'offline' })
    await allInert()
  })
})
