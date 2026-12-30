/** A room and its lights with a style, on the page of a person who is not an administrator. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { blind, dimmerOff, dimmerOn, garage, thermostat } from '../../__fixtures__/controls'
import { contact } from '../../__fixtures__/demo-rooms'
import { widget } from '../../__fixtures__/documents'
import { personClient } from '../../__fixtures__/person-client'
import { lampOn, lockLocked, reading } from '../../__fixtures__/tiles'
import { type DrawnStyle, scaleOf } from '../../model/style-sizes'
import { openInCells, roomsWith, settled, slideTo, tilesFrom } from './room-host'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  sections: vi.fn(),
  run: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const LONG_PRESS_MS = 600
let tiles: readonly DeviceTile[] = []
let refused: readonly string[] = []

const silent = (tile: DeviceTile): DeviceTile => ({ ...tile, state: 'offline', lit: false })
/** For who may only look: its state, and nothing to ask of it. */
const looked = (tile: DeviceTile): DeviceTile => ({
  ...tile,
  primary: null,
  primaryGated: true,
  rowActions: [],
})

type Drawn = Extract<DrawnStyle, 'simple' | 'control'>
const drawn = (kind: 'room' | 'room-lights', style: Drawn): DashboardWidget => ({
  ...widget('styled01', kind, [], { roomId: 'living' }),
  look: { style },
})
const open = (kind: 'room' | 'room-lights', style: Drawn, w: number, h = 1): Promise<void> =>
  openInCells({ w, h }, drawn(kind, style))
const sent = (): readonly unknown[] =>
  hub.run.mock.calls.map(([input]) => [input.deviceId, input.action, input.value])
const list = async (): Promise<ReturnType<typeof within>> =>
  within(await screen.findByRole('dialog'))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 94),
  )
  tiles = [dimmerOn(1), dimmerOff(2), lampOn(3)]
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

describe('the lights of a room with a style', () => {
  it('in one cell turn off at one press, and ask nothing', async () => {
    await open('room-lights', 'control', 1)
    const cell = await screen.findByRole('button', { name: /2 of 3 on: Turn all off/ })
    expect(cell.textContent).toBe('2 of 3')
    fireEvent.click(cell)
    await settled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent()).toEqual([
      [1, 'turnOff', undefined],
      [3, 'turnOff', undefined],
    ])
  })

  it('in one cell open one by one on a long press, which turns nothing off', async () => {
    await open('room-lights', 'control', 1)
    const cell = await screen.findByRole('button', { name: /Turn all off/ })
    fireEvent.pointerDown(cell, { button: 0, clientX: 5, clientY: 5 })
    await act(() => new Promise((done) => setTimeout(done, LONG_PRESS_MS)))
    fireEvent.pointerUp(cell)
    fireEvent.click(cell, { detail: 1 })
    expect((await list()).getAllByRole('listitem')).toHaveLength(3)
    expect(hub.run).not.toHaveBeenCalled()
  })

  it.each([
    [2, 1],
    [4, 1],
    [2, 2],
    [4, 2],
    [6, 2],
  ])('at %ix%i have one button and one brightness for all', async (w, h) => {
    await open('room-lights', 'control', w, h)
    expect(await screen.findByRole('button', { name: 'Turn all off' })).toBeTruthy()
    const bar = screen.getByRole('slider', { name: 'Brightness of the lights' })
    const upright = w === 2 && h === 2
    expect(bar.getAttribute('aria-orientation')).toBe(upright ? 'vertical' : 'horizontal')
    expect(screen.getByText(w === 2 ? 'Living room' : 'Lights, Living room')).toBeTruthy()
    // In one row there is no room for the button of the list.
    expect(screen.queryByRole('button', { name: 'One by one' }) !== null).toBe(h > 1)
  })

  it('send a brightness to those that are on', async () => {
    await open('room-lights', 'control', 4)
    await screen.findByRole('slider', { name: 'Brightness of the lights' })
    slideTo('Brightness of the lights', 30)
    await settled()
    expect(sent()).toContainEqual([1, 'setLevel', 30])
    expect(sent()).not.toContainEqual([2, 'setLevel', 30])
  })

  it('that nobody can say anything of are not off, and have nothing to press', async () => {
    tiles = [silent(dimmerOn(1)), silent(lampOn(2))]
    await open('room-lights', 'control', 4, 2)
    expect(await screen.findByText('2 do not answer')).toBeTruthy()
    expect(screen.queryByText(/0 of|Off/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Turn all/ })).toBeNull()
  })

  it('give who may only look their state', async () => {
    tiles = [looked(lampOn(1)), looked({ ...lampOn(2), state: 'off', lit: false })]
    await open('room-lights', 'control', 2)
    expect(await screen.findByText('1 of 2 on')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Turn all/ })).toBeNull()
  })

  it('in the simple style open one by one, and command nothing', async () => {
    await open('room-lights', 'simple', 4)
    expect(await screen.findByText('2 of 3')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open the list: Lights, Living room' }))
    expect((await list()).getAllByRole('listitem')).toHaveLength(3)
    expect(hub.run).not.toHaveBeenCalled()
  })
})

describe('a room with a style', () => {
  beforeEach(() => {
    tiles = [
      dimmerOn(1),
      lampOn(2),
      thermostat(3, 'heating', 'Radiator'),
      blind(4, 60),
      contact(5, true),
      lockLocked(6),
      reading(7, 'temperature', 'Shelf', '21.4°'),
    ]
  })
  const chips = (): (string | null)[] =>
    screen
      .getAllByRole('button', { name: /^(Lights|Climate|Covers),/ })
      .map(({ textContent }) => textContent)

  it.each([
    [4, 1, ['2 on', '21°', '60%']],
    [2, 2, ['2 on', '21°', '60%']],
    [4, 2, ['2 on', '21°', '60%']],
    [6, 2, ['2 onLights', '21°Climate', '60%Covers']],
  ])('at %ix%i has its lights, its climate and its covers', async (w, h, words) => {
    await open('room', 'control', w, h)
    expect(await screen.findByRole('button', { name: 'Lights, 2 on' })).toBeTruthy()
    expect(chips()).toEqual(words)
    // What is open is said where there is room for it.
    expect(screen.queryByText(/1 door or window open/) !== null).toBe(w >= 4 && h > 1)
  })

  it.each([
    [4, 1],
    [2, 2],
    [4, 2],
    [6, 2],
  ])('at %ix%i says that none is on in the words it says how many are', async (w, h) => {
    tiles = [dimmerOff(1), dimmerOff(2)]
    await open('room', 'control', w, h)
    const chip = await screen.findByRole('button', { name: 'Lights, 0 on' })
    expect(within(chip).getByText('0 on')).toBeVisible()
  })

  it('opens the devices of one kind, and commands none by itself', async () => {
    await open('room', 'control', 2, 2)
    fireEvent.click(await screen.findByRole('button', { name: 'Lights, 2 on' }))
    expect((await list()).getAllByRole('listitem')).toHaveLength(2)
    expect(hub.run).not.toHaveBeenCalled()
  })

  it.each([
    [1, '21.4°'],
    [2, '21.4°, 2 lights'],
    [4, '2 lights on, 1 door or window open'],
  ])('in the simple style, %i cells wide, says how it is', async (w, words) => {
    await open('room', 'simple', w)
    expect(await screen.findByText(words)).toBeTruthy()
  })

  it('opens all its devices, where a lock still asks first', async () => {
    await open('room', 'simple', 2)
    fireEvent.click(await screen.findByRole('button', { name: 'Open the list: Living room' }))
    const devices = await list()
    expect(devices.getAllByRole('listitem')).toHaveLength(tiles.length)
    fireEvent.click(devices.getByRole('button', { name: /Unlock/ }))
    await settled()
    expect(hub.run).not.toHaveBeenCalled()
    const question = [
      ...screen.queryAllByRole('dialog'),
      ...screen.queryAllByRole('alertdialog'),
    ].at(-1)
    settlePrompt()
    fireEvent.click(within(question ?? document.body).getByRole('button', { name: 'Unlock' }))
    await settled()
    expect(hub.run).toHaveBeenCalledTimes(1)
  })

  it('opens nothing where a press was set to do nothing', async () => {
    await openInCells({ w: 2, h: 1 }, { ...drawn('room', 'simple'), tap: { kind: 'none' } })
    expect(await screen.findByText('21.4°, 2 lights')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Open the list/ })).toBeNull()
  })

  it('never says off or closed of what does not answer', async () => {
    tiles = [silent(dimmerOn(1)), silent(thermostat(3, 'heating', 'Radiator')), silent(blind(4, 0))]
    await open('room', 'control', 4, 2)
    expect(await screen.findByRole('button', { name: 'Lights, No answer' })).toBeTruthy()
    expect(chips()).toEqual(['No answer', 'No answer', 'No answer'])
  })

  it('without any of the three says so', async () => {
    tiles = [garage(1), lockLocked(2)]
    await open('room', 'control', 4)
    expect(await screen.findByText('No lights, climate or covers to show')).toBeTruthy()
  })

  it('that is not there says only that, at every size of it', async () => {
    hub.sections.mockResolvedValue(roomsWith([1], { locations: [] }))
    for (const { w, h } of scaleOf('room', 'simple', null)?.sizes ?? []) {
      await open('room', 'simple', w, h)
      const words = w === 1 ? 'Not available' : 'Nothing to show from this room'
      expect(await screen.findByText(words)).toBeTruthy()
      cleanup()
    }
  })
})
