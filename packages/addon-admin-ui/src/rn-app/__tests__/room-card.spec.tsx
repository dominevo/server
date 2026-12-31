/** A room of a page on the phone: how it is, one button for its lights and one for its blinds. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blind } from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn, offline, reading, tile } from '../../dashboards/__fixtures__/tiles'
import { answers, dialog, ok, open, pause, sent } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const CARD = { w: 4, h: 2 }
const room = (
  config: DashboardWidget['config'] = {},
  over: Partial<DashboardWidget> = {},
): DashboardWidget => ({
  ...widget('roomcard1', 'room', [], { roomId: 'room1', ...config }),
  ...over,
})

function serve(tiles: readonly DeviceTile[], card: DashboardWidget = room()) {
  const hub = servePage(tiles, [card], CARD)
  hub.room = tiles.map(({ authority }) => authority)
  return hub
}

const silentLamp = (id: number): DeviceTile => ({
  ...lampOff(id, 'Cellar'),
  state: 'offline',
  primary: null,
  rowActions: [],
})

const card = async (name = 'Living room'): Promise<HTMLElement> =>
  screen.findByTestId(`room-${name}`, undefined, { timeout: 3_000 })
const button = (name: string | RegExp): HTMLElement | null => screen.queryByRole('button', { name })

describe('a room on a page of the phone', () => {
  it('says its name, how warm and damp it is and how many lights are on', async () => {
    serve([
      lampOn(1, 'Sofa'),
      lampOn(2, 'Table'),
      lampOff(3, 'Shelf'),
      reading(4, 'temperature', 'Air', '21.4°'),
      reading(5, 'humidity', 'Damp', '48%'),
    ])
    open()
    const shown = await card()
    within(shown).getByText('Living room')
    within(shown).getByText('21.4°, 48%')
    within(shown).getByText('2 lights on')
  })

  it('says one light in the singular', async () => {
    serve([lampOn(1, 'Sofa')])
    open()
    within(await card()).getByText('1 light on')
  })

  it('says everything is off only where every lamp answered', async () => {
    serve([lampOff(1, 'Sofa'), lampOff(2, 'Table')])
    open()
    within(await card()).getByText('All off')
  })

  it('does not count a silent lamp as off: it says it does not answer', async () => {
    serve([lampOff(1, 'Sofa'), silentLamp(2)])
    open()
    const shown = await card()
    within(shown).getByText('1 does not answer')
    expect(within(shown).queryByText('All off')).toBeNull()
  })

  it('says what is open and what does not answer beside the readings', async () => {
    const contact = tile(2, {
      kind: 'sensor-binary',
      role: 'contact',
      state: 'open',
      name: 'Balcony',
    })
    serve([reading(1, 'temperature', 'Air', '20°'), contact, offline(3), silentLamp(4)])
    open()
    within(await card()).getByText('20°, 1 door or window open, 1 does not answer')
  })

  it('turns off every lit lamp with one press, and asks nothing', async () => {
    serve([lampOn(1, 'Sofa'), lampOn(2, 'Table'), lampOff(3, 'Shelf')])
    answers(() => ok())
    open()
    await card()
    fireEvent.click(screen.getByRole('button', { name: 'Turn all lights off, Living room' }))
    await waitFor(() => expect(sent()).toEqual(['turnOff', 'turnOff']))
    expect(dialog()).toBeNull()
  })

  it('turns them all on where none is', async () => {
    serve([lampOff(1, 'Sofa'), lampOff(2, 'Table')])
    answers(() => ok())
    open()
    await card()
    fireEvent.click(screen.getByRole('button', { name: 'Turn all lights on, Living room' }))
    await waitFor(() => expect(sent()).toEqual(['turnOn', 'turnOn']))
  })

  it('has no button where the room has no lamp and no blind', async () => {
    serve([reading(1, 'temperature', 'Air', '20°')])
    open()
    await card()
    expect(button(/lights/)).toBeNull()
    expect(button(/Blinds/)).toBeNull()
  })

  it('offers no lamp button to who may only look', async () => {
    serve([{ ...lampOn(1, 'Sofa'), primary: null, primaryGated: true, rowActions: [] }])
    open()
    within(await card()).getByText('1 light on')
    expect(button(/lights/)).toBeNull()
  })

  it('opens the sheet of its only blind', async () => {
    serve([blind(1, 60, 'Window blind')])
    open()
    await card()
    fireEvent.click(screen.getByRole('button', { name: 'Blinds, Living room' }))
    await waitFor(() => expect(within(dialog() ?? document.body).getByText('Window blind')))
    expect(sent()).toEqual([])
  })

  it('lists several blinds, and each opens its own sheet', async () => {
    serve([blind(1, 60, 'Balcony'), blind(2, 0, 'Street')])
    open()
    await card()
    fireEvent.click(screen.getByRole('button', { name: 'Blinds, Living room' }))
    const list = dialog()
    if (!list) throw new Error('no list')
    fireEvent.click(within(list).getByRole('button', { name: /^Street/ }))
    await pause(100)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    within(dialog() ?? document.body).getByText('Street')
    expect(within(dialog() ?? document.body).queryByText('Balcony')).toBeNull()
  })

  it('opens the page its tap was set to', async () => {
    const hub = serve([lampOn(1, 'Sofa')], room({}, { tap: { kind: 'page', pageId: 'pagetwo2' } }))
    hub.more = [widget('second001', 'device-tile', [1])]
    open()
    await card()
    fireEvent.click(screen.getByRole('button', { name: 'Open Upstairs' }))
    await waitFor(() => expect(screen.queryByTestId('room-Living room')).toBeNull())
  })

  it('is not pressed where no tap was set', async () => {
    serve([lampOn(1, 'Sofa')])
    open()
    await card()
    expect(button(/^Open /)).toBeNull()
  })

  it('goes by the title it was given, and hides it where asked', async () => {
    serve([lampOn(1, 'Sofa')], room({ title: 'Lounge' }, { look: { title: 'hidden' } }))
    open()
    const shown = await card('Lounge')
    expect(within(shown).queryByText('Lounge')).toBeNull()
    within(shown).getByLabelText('Lounge, 1 light on')
  })

  it('says why there is nothing where the room is gone', async () => {
    serve([], room({ roomId: 'another' }))
    open()
    await screen.findByRole('button', { name: /Nothing to show/ }, { timeout: 3_000 })
  })

  it('speaks Italian', async () => {
    host.language = 'it'
    serve([lampOn(1, 'Divano'), lampOn(2, 'Tavolo')])
    open()
    within(await card()).getByText('2 luci accese')
    screen.getByRole('button', { name: 'Spegni tutte le luci, Living room' })
  })
})
