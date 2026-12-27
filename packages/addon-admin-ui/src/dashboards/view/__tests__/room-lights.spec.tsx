/** The lights of a room, on the page of a person who is not an administrator. */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { blind, dimmerOff, dimmerOn, garage } from '../../__fixtures__/controls'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { lampOff, lampOn, lockLocked } from '../../__fixtures__/tiles'
import { openWidget, roomsWith, settled, slideTo, tilesFrom } from './room-host'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  listeners: new Map<string, ReadonlySet<(event: unknown) => void>>(),
  sections: vi.fn(),
  run: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: (category: string, listener: (event: unknown) => void) => {
    hub.listeners.set(category, new Set([...(hub.listeners.get(category) ?? []), listener]))
  },
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../data/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

let tiles: readonly DeviceTile[] = []
let refused: readonly string[] = []

/** Without a brightness, and off or on. */
const plainOn = (id: number): DeviceTile => ({
  ...lampOn(id),
  value: null,
  rowActions: lampOn(id).rowActions?.slice(0, 1),
})
const silent = (tile: DeviceTile): DeviceTile => ({ ...tile, state: 'offline', lit: false })

const open = (config: Record<string, unknown> = { roomId: 'living' }): Promise<void> =>
  openWidget(widget('lights01', 'room-lights', [], config))
const sent = (): readonly unknown[] =>
  hub.run.mock.calls.map(([input]) => [input.deviceId, input.action, input.value])
const BAR = 'Brightness of the lights'

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 94),
  )
  tiles = [dimmerOn(1), dimmerOff(2), plainOn(3), lampOff(4), silent(dimmerOn(5))]
  hub.listeners.clear()
  hub.sections.mockReset().mockImplementation(async () => roomsWith(tiles.map((t) => t.authority)))
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  const person = personClient({
    'deviceTiles.listSections': hub.sections,
    'deviceTiles.getTiles': tilesFrom(() => tiles),
    'deviceTiles.run': hub.run,
  })
  hub.client.current = person.client
  refused = person.refused
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  expect(refused).toEqual([])
})

describe('the lights of a room', () => {
  it('counts those that are on, and says the one that does not answer', async () => {
    await open()
    expect(await screen.findByText('2 of 5 on, 1 does not answer')).toBeTruthy()
    expect(screen.getByText('Lights, Living room')).toBeTruthy()
  })

  it('counts lights only, never what is not a light', async () => {
    tiles = [dimmerOn(1), blind(2), garage(3), lockLocked(4)]
    await open()
    expect(await screen.findByText('1 of 1 on')).toBeTruthy()
  })

  it('says nothing about lights of which none answers but that', async () => {
    tiles = [silent(dimmerOn(1)), silent(lampOn(2))]
    await open()
    expect(await screen.findByText('2 do not answer')).toBeTruthy()
    expect(screen.queryByText(/ on/)).toBeNull()
  })

  it('turns off each light that is on with one press, and asks nothing', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn all off' }))
    await settled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent()).toEqual([
      [1, 'turnOff', undefined],
      [3, 'turnOff', undefined],
    ])
  })

  it('turns on all of them when none is on', async () => {
    tiles = [dimmerOff(1), lampOff(2)]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn all on' }))
    await settled()
    expect(sent()).toEqual([
      [1, 'turnOn', undefined],
      [2, 'turnOn', undefined],
    ])
  })

  it('sends a brightness once, at release, and only to those that are on and have one', async () => {
    await open()
    await screen.findByRole('slider', { name: BAR })
    slideTo(BAR, 30)
    await settled()
    expect(sent()).toEqual([[1, 'setLevel', 30]])
  })

  it('a brightness with none on turns the others on, and zero turns them off', async () => {
    tiles = [dimmerOff(1), lampOff(2)]
    await open()
    await screen.findByRole('slider', { name: BAR })
    slideTo(BAR, 40)
    await settled()
    expect(sent()).toEqual([
      [1, 'setLevel', 40],
      [2, 'turnOn', undefined],
    ])
    cleanup()
    hub.run.mockClear()
    tiles = [dimmerOn(1), plainOn(2)]
    await open()
    await screen.findByRole('slider', { name: BAR })
    slideTo(BAR, 0)
    await settled()
    expect(sent()).toEqual([
      [1, 'turnOff', undefined],
      [2, 'turnOff', undefined],
    ])
  })

  it('has no bar when no light has a brightness', async () => {
    tiles = [plainOn(1), lampOff(2)]
    await open()
    expect(await screen.findByRole('button', { name: 'Turn all off' })).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('says how many did not do it', async () => {
    hub.run.mockImplementation(async ({ deviceId }: { deviceId: number }) => {
      if (deviceId === 3) throw new Error('no answer')
      return { status: 'ok', pending: false }
    })
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn all off' }))
    expect(await screen.findByText('1 of 2 did not do it')).toBeTruthy()
  })

  it('gives who may only look the state and nothing to press', async () => {
    const look = (tile: DeviceTile): DeviceTile => ({ ...tile, primary: null, rowActions: [] })
    tiles = [look(dimmerOn(1)), look(lampOff(2))]
    await open()
    expect(await screen.findByText('1 of 2 on')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Turn all/ })).toBeNull()
    expect(screen.getByRole('meter', { name: BAR })).toBeTruthy()
  })
})

describe('the room itself', () => {
  it('is followed: a light added later is counted', async () => {
    tiles = [dimmerOn(1)]
    await open()
    expect(await screen.findByText('1 of 1 on')).toBeTruthy()
    tiles = [dimmerOn(1), dimmerOff(2)]
    const told = hub.listeners.get('device.meta-changed')
    if (!told) throw new Error(`no listener in ${[...hub.listeners.keys()].join()}`)
    act(() =>
      told.forEach((tell) => tell({ data: { deviceId: 2 }, source: { type: 'device', id: 2 } })),
    )
    await waitFor(() => expect(screen.getByText('1 of 2 on')).toBeTruthy(), { timeout: 8000 })
  }, 12_000)

  it('without lights says so, and one not in the answer says nothing of why', async () => {
    tiles = [blind(1)]
    await open()
    expect(await screen.findByText('No lights to show')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
    cleanup()
    await open({ roomId: 'attic' })
    expect(await screen.findByText('Nothing to show from this room')).toBeTruthy()
    expect(document.body.textContent).not.toContain('attic')
  })

  it('that could not be read is not an empty one', async () => {
    hub.sections.mockRejectedValue(forbidden())
    await open()
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy()
    expect(screen.queryByText('Nothing to show from this room')).toBeNull()
    hub.sections.mockResolvedValue(roomsWith([1, 2, 3, 4, 5]))
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText('2 of 5 on, 1 does not answer')).toBeTruthy()
  })

  it('is not asked for by a page without such a widget', async () => {
    tiles = [lampOn(1)]
    await openWidget(widget('tile0001', 'device-tile', [1]))
    await screen.findByText('Lamp')
    expect(hub.sections).not.toHaveBeenCalled()
  })
})
