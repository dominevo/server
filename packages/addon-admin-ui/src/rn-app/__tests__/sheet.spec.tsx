// @vitest-environment jsdom
/** The sheet of a device: how it opens and closes, and what it sends. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail, lampViewOnly, lockDetail } from '../../dashboards/__fixtures__/details'
import { lampOn, lockLocked } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, pause, press, yes, yesNow } from './command-screen'
import { change, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { type PageHub, servePage } from './page-hub'

const sheet = (name: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name }, { timeout: 3_000 })
const hold = async (name: string): Promise<void> => {
  fireEvent.contextMenu(await button(name))
}

const serveLamp = (detail = lampDetail(1)): PageHub => {
  const hub = servePage([detail.tile])
  host.answers.set('deviceTiles.getDetail', () => ({ unchanged: false, revision: 'r', detail }))
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
  return hub
}

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the sheet of a device', () => {
  it('opens at a long press, which commands nothing', async () => {
    serveLamp()
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await within(shown).findByRole('button', { name: 'Candle' })
    expect(host.sent).toHaveLength(0)
  })

  it('offers itself to a screen reader as an action', async () => {
    serveLamp()
    open()
    const tile = await button('Lamp')
    expect(tile.getAttribute('data-actions')).toContain('Details')
  })

  it('opens at a press where the tile has nothing else to do', async () => {
    const detail = lampViewOnly(1)
    serveLamp(detail)
    open()
    await press('Lamp')
    await sheet('Lamp')
    expect(host.attempts).toHaveLength(0)
  })

  it('is one however many presses ask for it', async () => {
    serveLamp()
    open()
    await hold('Lamp')
    await hold('Lamp')
    await sheet('Lamp')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('sends a control through the commander, once', async () => {
    serveLamp()
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    fireEvent.click(await within(shown).findByRole('button', { name: 'Candle' }))
    fireEvent.click(within(shown).getByRole('button', { name: 'Candle' }))
    await pause()
    expect(host.sent).toHaveLength(1)
  })

  it('asks about a lock over the sheet before sending', async () => {
    const detail = lockDetail(1)
    const hub = serveLamp(detail)
    hub.tiles.set(1, lockLocked(1))
    open()
    await hold(detail.tile.name)
    const shown = await sheet(detail.tile.name)
    const [first] = await within(shown).findAllByRole('button', { name: 'Unlock' })
    if (!first) throw new Error('the lock offers nothing')
    fireEvent.click(first)
    await pause()
    // One modal: the question takes the place of the controls, in the sheet that is open.
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    within(shown).getByRole('button', { name: 'Cancel' })
    expect(host.sent).toHaveLength(0)
  })

  it('takes no yes given at once, and one given after reading', async () => {
    const detail = lockDetail(1)
    const hub = serveLamp(detail)
    hub.tiles.set(1, lockLocked(1))
    open()
    await hold(detail.tile.name)
    const shown = await sheet(detail.tile.name)
    fireEvent.click(await within(shown).findByRole('button', { name: 'Unlock' }))
    yesNow('Unlock')
    await pause()
    expect(host.sent).toHaveLength(0)
    await yes('Unlock')
    await pause()
    expect(host.sent).toHaveLength(1)
  })

  it('goes back to the controls when the question is left, and forgets it', async () => {
    const detail = lockDetail(1)
    const hub = serveLamp(detail)
    hub.tiles.set(1, lockLocked(1))
    open()
    await hold(detail.tile.name)
    const shown = await sheet(detail.tile.name)
    fireEvent.click(await within(shown).findByRole('button', { name: 'Unlock' }))
    fireEvent.click(await within(shown).findByRole('button', { name: 'Cancel' }))
    await within(shown).findByRole('button', { name: 'Unlock' })
    change({ frameActive: false })
    await waitFor(() => expect(dialog()).toBeNull())
    change({ frameActive: true })
    await pause(100)
    expect(dialog()).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })

  it('closes when the device goes', async () => {
    const hub = serveLamp()
    open()
    await hold('Lamp')
    await sheet('Lamp')
    hub.tiles.delete(1)
    fireDeviceChange(1)
    await waitFor(() => expect(dialog()).toBeNull(), { timeout: 3_000 })
  })

  it('closes when the app is not looked at', async () => {
    serveLamp()
    open()
    await hold('Lamp')
    await sheet('Lamp')
    change({ frameActive: false })
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('says the values are old and sends nothing when the hub leaves', async () => {
    serveLamp()
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await within(shown).findByRole('button', { name: 'Candle' })
    change({ status: 'offline' })
    await within(shown).findByText('These values are old: nothing is sent.')
    fireEvent.click(within(shown).getByRole('button', { name: 'Candle' }))
    await pause()
    expect(host.attempts).toHaveLength(0)
  })

  it('shows somebody who may only look the values and no control', async () => {
    serveLamp(lampViewOnly(1))
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await pause(100)
    expect(within(shown).queryByRole('button', { name: 'Candle' })).toBeNull()
    expect(within(shown).queryByTestId('sheet-level')).toBeNull()
  })

  it('keeps what was sent on a slider while a change of state arrives under it', async () => {
    serveLamp()
    host.commands.set('deviceTiles.runControl', () => ok({ tile: lampOn(1), pending: true }))
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    const bar = await within(shown).findByTestId('sheet-level')
    fireEvent.pointerDown(bar, { clientX: 0, clientY: 100 })
    fireEvent.pointerMove(bar, { clientX: 0, clientY: 80 })
    fireDeviceChange(1)
    fireEvent.pointerUp(bar, { clientX: 0, clientY: 80 })
    await pause()
    expect(host.sent).toHaveLength(1)
    expect(within(shown).getByText('80%')).toBeTruthy()
  })
})
