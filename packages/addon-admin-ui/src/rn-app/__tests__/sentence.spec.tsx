/** The sentence on top of a page of the phone: from the tiles of what the page shows, live. */
import type { DeviceTile } from '@dominevo/types'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn, lockLocked, reading, tile } from '../../dashboards/__fixtures__/tiles'
import { open, pause } from './command-screen'
import { change, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const contact = (id: number, state: 'open' | 'closed', name = 'Kitchen window'): DeviceTile =>
  tile(id, { kind: 'sensor-binary', role: 'contact', state, name })

const sentence = async (words: string): Promise<HTMLElement> =>
  screen.findByLabelText(words, undefined, { timeout: 3_000 })
const shownSentence = (): HTMLElement | null => screen.queryByTestId('page-sentence')

describe('the sentence on top of a page of the phone', () => {
  it('is read in one piece', async () => {
    servePage([lockLocked(1, 'Door'), lampOn(2), lampOn(3)])
    open()
    const shown = await sentence('Everything closed. 2 lights on.')
    expect(shown.textContent).toBe('Everything closed. 2 lights on.')
  })

  it('speaks Italian, one and many', async () => {
    host.language = 'it'
    servePage([contact(1, 'open', 'Finestra cucina'), lampOn(2)])
    open()
    await sentence('1 luce accesa. Aperto: Finestra cucina.')
  })

  it('follows the devices', async () => {
    const hub = servePage([contact(1, 'closed'), lampOff(2)])
    open()
    await sentence('Everything closed.')
    hub.tiles.set(1, contact(1, 'open'))
    act(() => fireDeviceChange(1))
    await sentence('Open: Kitchen window.')
  })

  it('says the readings of a page of one room', async () => {
    servePage([reading(1, 'temperature', 'Air', '21.4°'), reading(2, 'humidity', 'Damp', '48%')])
    open()
    await sentence('21.4° with 48% humidity.')
  })

  it('counts the devices of the rooms a page draws, and says no readings of them', async () => {
    const hub = servePage(
      [lockLocked(1), reading(2, 'temperature', 'Air', '21°'), lampOn(3)],
      [widget('roomcard1', 'room', [], { roomId: 'room1' })],
      { w: 4, h: 2 },
    )
    hub.room = [1, 2, 3]
    open()
    await sentence('Everything closed. 1 light on.')
  })

  it('counts of a widget of the lights of a room only the lights', async () => {
    const hub = servePage(
      [contact(1, 'open'), lampOn(3)],
      [widget('lightscrd', 'room-lights', [], { roomId: 'room1' })],
      { w: 4, h: 2 },
    )
    hub.room = [1, 3]
    open()
    await sentence('1 light on.')
  })

  it('never counts what is hidden on this screen', async () => {
    const hidden = { ...deviceWidget(2), visible: { screens: ['tablet' as const] } }
    servePage([lampOn(1), lampOn(2)], [deviceWidget(1), hidden])
    open()
    await sentence('1 light on.')
  })

  it('is not there where there is nothing to say', async () => {
    servePage([lampOff(1)])
    open()
    await screen.findByRole('button', { name: /^Lamp/ }, { timeout: 3_000 })
    await pause(50)
    expect(shownSentence()).toBeNull()
  })

  it('says nothing of values that are old', async () => {
    servePage([lockLocked(1)])
    open()
    await sentence('Everything closed.')
    act(() => change({ status: 'offline' }))
    await waitFor(() => expect(shownSentence()).toBeNull())
  })
})
