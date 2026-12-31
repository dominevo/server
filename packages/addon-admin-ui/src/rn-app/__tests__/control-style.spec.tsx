/** A blind, a light and a fan in the style that shows their commands (planning#1696). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blind, dimmerOn, fanOn, garage } from '../../dashboards/__fixtures__/controls'
import { answers, button, dialog, ok, open, press, sent } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const styled = (id: number): DashboardWidget => ({
  ...deviceWidget(id),
  look: { style: 'control' },
})

function show(tile: DeviceTile, cells: Cells): void {
  servePage([tile], [styled(tile.authority)], cells)
  answers(() => ok())
  open()
}

const bar = (): Element | null => document.querySelector('[data-drag="true"]')

describe('a blind in the control style', () => {
  it('has up, stop and down under its name and state, and no bar in two cells', async () => {
    show(blind(1), { w: 2, h: 1 })

    for (const name of ['Open', 'Stop', 'Close']) await button(name)
    expect(screen.getByText('Blind')).toBeTruthy()
    expect(screen.getByText('60%')).toBeTruthy()
    expect(bar()).toBeNull()

    await press('Stop')
    await waitFor(() => expect(sent()).toEqual(['stop']))
  })

  it('has its bar too where there is room, and two directions in two by two', async () => {
    show(blind(1), { w: 2, h: 2 })

    await button('Open')
    await button('Close')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(bar()).not.toBeNull()
  })

  it('keeps the question of a garage door', async () => {
    show(garage(1), { w: 2, h: 1 })

    await press('Open')

    await waitFor(() => expect(dialog()).not.toBeNull())
    expect(host.sent).toEqual([])
  })

  it('is drawn as before without the style', async () => {
    servePage([blind(1)])
    open()

    await screen.findByText('Blind')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  it('is drawn as before for who may only look', async () => {
    show({ ...blind(1), primary: null, primaryGated: true, rowActions: [] }, { w: 2, h: 1 })

    await screen.findByText('Blind')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })
})

describe('a light and a fan in the control style', () => {
  it('have power beside the level in one row', async () => {
    show(dimmerOn(1), { w: 2, h: 1 })

    await button('Turn off')
    expect(bar()).not.toBeNull()
    await press('Turn off')

    await waitFor(() => expect(sent()).toEqual(['turnOff']))
  })

  it('are one button in one cell', async () => {
    show(fanOn(1), { w: 1, h: 1 })

    await press('Fan: Turn off')

    await waitFor(() => expect(sent()).toEqual(['turnOff']))
  })

  it('open the device at a long press of a button, and command nothing', async () => {
    show(dimmerOn(1), { w: 4, h: 2 })

    fireEvent.contextMenu(await button('Turn off'))

    await waitFor(() => expect(dialog()).not.toBeNull())
    expect(host.sent).toEqual([])
  })
})
