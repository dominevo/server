/** A room on the page of a person who is not an administrator. */
import type { DeviceTile } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'
import { blind, dimmerOff, dimmerOn, garage, thermostat } from '../../__fixtures__/controls'
import { contact } from '../../__fixtures__/demo-rooms'
import { widget } from '../../__fixtures__/documents'
import { personClient } from '../../__fixtures__/person-client'
import { lampOff, lockLocked, reading } from '../../__fixtures__/tiles'
import { openWidget, roomsWith, settled, tilesFrom } from './room-host'

const hub = vi.hoisted(() => ({ client: { current: null as unknown }, run: vi.fn() }))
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

let tiles: readonly DeviceTile[] = []
let hiddenFromPerson: readonly number[] = []
let refused: readonly string[] = []
const silent = (tile: DeviceTile): DeviceTile => ({ ...tile, state: 'offline', lit: false })
const open = (): Promise<void> => openWidget(widget('room0001', 'room', [], { roomId: 'living' }))
const sent = (): readonly unknown[] =>
  hub.run.mock.calls.map(([input]) => [input.deviceId, input.action, input.value])

/** Presses the bar at a height of it: it is 94 px tall here. */
function pressAt(name: string, clientY: number): void {
  const bar = screen.getByRole('slider', { name })
  const point = { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 50, clientY }
  fireEvent.pointerDown(bar, point)
  fireEvent.pointerUp(bar, point)
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 100),
  )
  hiddenFromPerson = []
  tiles = [
    dimmerOn(1, 'Sofa lamp'),
    dimmerOff(2, 'Table lamp'),
    reading(3, 'temperature', 'Temperature', '21.4°'),
    contact(4, true),
    contact(5, false),
    thermostat(6, 'heating', 'Radiator'),
    blind(7, 60, 'Left blind'),
    blind(8, 100, 'Right blind'),
  ]
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  const person = personClient({
    'deviceTiles.listSections': async () => roomsWith(tiles.map((one) => one.authority)),
    'deviceTiles.getTiles': tilesFrom(() =>
      tiles.filter(({ authority }) => !hiddenFromPerson.includes(authority)),
    ),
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

describe('a room', () => {
  it('says its name, how warm it is and what is open', async () => {
    await open()
    expect(await screen.findByText('21.4°, 1 door or window open')).toBeTruthy()
    expect(screen.getByText('Living room')).toBeTruthy()
  })

  it('has a tile for its lights, its climate and its covers', async () => {
    await open()
    expect(await screen.findByRole('button', { name: 'Lights, 1 on' })).toBeTruthy()
    expect(screen.getByText('21°')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Covers, 2 of 2 open' })).toBeTruthy()
  })

  it('has no tile for what it has not, and none for a garage or a lock', async () => {
    tiles = [lampOff(1, 'Ceiling'), garage(2), lockLocked(3)]
    await open()
    await screen.findByRole('button', { name: 'Turn on: Ceiling, Off' })
    const buttons = screen.getAllByRole('button').map((one) => one.getAttribute('aria-label') ?? '')
    expect(buttons.filter((name) => /Covers|Climate|Garage|Front door/.test(name))).toEqual([])
    expect(screen.queryAllByRole('meter')).toEqual([])
    expect(screen.queryAllByRole('slider')).toEqual([])
  })

  it('a garage beside a blind is not one of its covers', async () => {
    tiles = [blind(1, 60, 'Left blind'), blind(2, 0, 'Right blind'), garage(3)]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Covers, \d of 2 open$/ }))
    const list = within(await screen.findByRole('dialog'))
    settlePrompt()
    expect(list.getAllByRole('listitem')).toHaveLength(2)
    expect(list.queryByText('Garage door')).toBeNull()
  })

  it('a cover that does not answer is not an open one', async () => {
    tiles = [blind(1, 60, 'Left blind'), silent(blind(2, 60, 'Right blind'))]
    await open()
    expect(await screen.findByRole('button', { name: 'Covers, 1 of 2 open' })).toBeTruthy()
  })

  it('with several lights opens them, each with its own command', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Lights, 1 on' }))
    const list = within(await screen.findByRole('dialog'))
    settlePrompt()
    expect(list.getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(list.getByRole('button', { name: 'Turn on: Table lamp' }))
    await settled()
    expect(sent()).toEqual([[2, 'turnOn', undefined]])
  })

  it('one button turns all its lights off', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn all off' }))
    await settled()
    expect(sent()).toEqual([[1, 'turnOff', undefined]])
  })

  it('moves its only light, its only cover and its only thermostat here', async () => {
    tiles = [dimmerOn(1, 'Lamp'), blind(2, 60, 'Blind'), thermostat(3, 'heating', 'Radiator')]
    await open()
    await screen.findByRole('slider', { name: 'Level: Lamp' })
    pressAt('Level: Lamp', 70)
    await settled()
    pressAt('How far open: Blind', 25)
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'More: Radiator' }))
    await waitFor(() => expect(sent()).toHaveLength(3), { timeout: 2000 })
    expect(sent()).toEqual([
      [1, 'setLevel', 30],
      [2, 'setPosition', 75],
      [3, 'setSetpoint', 21.5],
    ])
  })

  it('a light without a brightness is switched, not dimmed', async () => {
    tiles = [lampOff(1, 'Ceiling')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on: Ceiling, Off' }))
    await settled()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(sent()).toEqual([[1, 'turnOn', undefined]])
  })

  it('says what does not answer, and never as off or closed', async () => {
    tiles = [silent(dimmerOn(1)), silent(blind(2)), dimmerOn(3), silent(contact(4, false))]
    await open()
    expect(await screen.findByText('3 do not answer')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lights, 1 on' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Covers, No answer' })).toBeTruthy()
  })

  it('gives no sign of a device that is not for this person', async () => {
    hiddenFromPerson = [2, 4, 7]
    await open()
    expect(await screen.findByText('21.4°')).toBeTruthy()
    expect(screen.queryByText(/ open|answer|not read/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/Table lamp|Left blind/)
  })

  it('without any of the three says so', async () => {
    tiles = [reading(1, 'temperature', 'Temperature', '18°')]
    await open()
    expect(await screen.findByText('No lights, climate or covers to show')).toBeTruthy()
    expect(screen.getByText('18°')).toBeTruthy()
  })
})
