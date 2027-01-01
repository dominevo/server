// @vitest-environment jsdom
/** The lights of a room in the style that shows their commands: one button and one bar for all. */
import type { DeviceTile } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dimmerOff, dimmerOn } from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { lampOff, lampOn, lockLocked, offline } from '../../dashboards/__fixtures__/tiles'
import { answers, button, dialog, ok, open, pause } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const ROOM = [dimmerOn(2, 'Sofa'), dimmerOff(3, 'Desk'), lampOn(4, 'Shelf')]

function show(cells: Cells, tiles: readonly DeviceTile[] = ROOM, style = 'control'): void {
  const lights = widget('roomlights1', 'room-lights', [], { roomId: 'room1' })
  const hub = servePage(tiles, [{ ...lights, look: { style } }], cells)
  hub.room = tiles.map((one) => one.authority)
  answers(() => ok())
  open()
}

const bar = (): Element | null => document.querySelector('[data-drag="true"]')
/** What was sent, as "device:action" and the value where there is one. */
const sent = (): string[] =>
  host.sent
    .map((one) => {
      const input = Object(one.input)
      const ref = Object(Reflect.get(input, 'ref'))
      const value = Reflect.get(input, 'value')
      const said = `${Reflect.get(ref, 'deviceId')}:${Reflect.get(input, 'action')}`
      return value === undefined ? said : `${said}=${value}`
    })
    .sort()

function drag(by: number): void {
  const box = bar()
  if (!box) throw new Error('no bar')
  fireEvent.pointerDown(box, { clientX: 0, clientY: 0 })
  fireEvent.pointerMove(box, { clientX: by, clientY: 0 })
  fireEvent.pointerUp(box)
}

describe('the lights of a room in the control style', () => {
  it('are one button in one cell, which says how many are on and turns them all off', async () => {
    show({ w: 1, h: 1 })

    const all = await button('Lights of Living room: Turn all lights off')
    expect(within(all).getByText('2 of 3')).toBeTruthy()
    fireEvent.click(all)

    await waitFor(() => expect(sent()).toEqual(['2:turnOff', '4:turnOff']))
  })

  it('turn on together when none is', async () => {
    show({ w: 1, h: 1 }, [dimmerOff(3, 'Desk'), lampOff(5, 'Door')])

    fireEvent.click(await button('Lights of Living room: Turn all lights on'))

    await waitFor(() => expect(sent()).toEqual(['3:turnOn', '5:turnOn']))
  })

  it('have the room and the count over a power button and one bar in one row', async () => {
    show({ w: 2, h: 1 })

    await button('Turn all lights off')
    expect(screen.getByText('Living room')).toBeTruthy()
    expect(screen.getByText('2 of 3')).toBeTruthy()
    expect(bar()).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'One by one' })).toBeNull()
  })

  it('send a brightness to the ones that are on', async () => {
    show({ w: 4, h: 1 })
    await button('Turn all lights off')

    drag(20)

    // The one that is off is left as it is.
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[0]).toMatch(/^2:setLevel=\d+$/)
    expect(sent()[1]).toMatch(/^4:setLevel=\d+$/)
  })

  it('have their header, the bar, the power and the list in two rows', async () => {
    show({ w: 4, h: 2 })

    await button('Turn all lights off')
    expect(screen.getByText('Lights of Living room')).toBeTruthy()
    expect(screen.getByText('2 of 3 on')).toBeTruthy()
    expect(bar()).not.toBeNull()
    fireEvent.click(await button('One by one'))

    const list = await screen.findByRole('dialog', { name: 'Lights of Living room' })
    fireEvent.click(within(list).getByRole('button', { name: /^Desk/ }))
    await screen.findByRole('dialog', { name: 'Desk' })
    expect(host.sent).toHaveLength(0)
  })

  it('open the list at a long press of the one cell, and send nothing', async () => {
    show({ w: 1, h: 1 })

    fireEvent.contextMenu(await button('Lights of Living room: Turn all lights off'))

    await screen.findByRole('dialog', { name: 'Lights of Living room' })
    await pause()
    expect(host.sent).toHaveLength(0)
  })

  it('say how many do not answer, and never count them as off', async () => {
    show({ w: 4, h: 2 }, [dimmerOn(2, 'Sofa'), { ...offline(6, 'Cellar'), kind: 'light' }])

    await button('Turn all lights off')
    expect(screen.getByText('1 of 2 on, 1 does not answer')).toBeTruthy()
  })

  it('stay as without the style where none answers', async () => {
    show({ w: 2, h: 1 }, [{ ...offline(6, 'Cellar'), kind: 'light' }])

    await screen.findByText('Lights of Living room')
    await pause()
    expect(screen.queryByRole('button', { name: /Turn all lights/ })).toBeNull()
    expect(bar()).toBeNull()
  })

  it('never switch what is not a light of the room', async () => {
    show({ w: 1, h: 1 }, [lampOn(4, 'Shelf'), lockLocked(7, 'Gate')])

    fireEvent.click(await button('Lights of Living room: Turn all lights off'))

    await waitFor(() => expect(sent()).toEqual(['4:turnOff']))
    expect(dialog()).toBeNull()
  })

  it('are drawn as before without the style', async () => {
    show({ w: 4, h: 2 }, ROOM, 'none-such')

    await screen.findByText('On: 2')
    expect(bar()).toBeNull()
  })
})
