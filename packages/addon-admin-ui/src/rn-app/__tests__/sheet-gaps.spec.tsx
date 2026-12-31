// @vitest-environment jsdom
/** The children of a sheet that must not be switched or must be asked, and what a question keeps. */
import type { DeviceHistorySeriesInfo, DeviceTile } from '@dominevo/types'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { alarmHome, garage } from '../../dashboards/__fixtures__/controls'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { lampOff, lampOn, lockLocked } from '../../dashboards/__fixtures__/tiles'
import { answers, button, ok, open, pause, yes } from './command-screen'
import { change, commandError, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

const series = (key: string, displayName: string): DeviceHistorySeriesInfo => ({
  key,
  scope: '',
  kind: 'gauge',
  unit: '°C',
  displayName,
  source: 'addon',
  values: null,
  firstTs: 0,
  lastTs: 1,
})

/** A cabinet with a main lamp, and the given others under it. */
function serve(...others: readonly DeviceTile[]): void {
  const main = lampOn(11, 'Cabinet')
  const hub = servePage([main], [deviceWidget(10)])
  hub.tiles.set(10, main)
  hub.tiles.set(11, lampOn(11, 'Strip'))
  for (const one of others) hub.tiles.set(one.authority, one)
  hub.containers = [
    { id: 10, primaryChildId: 11, childIds: [11, ...others.map((o) => o.authority)] },
  ]
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: lampDetail(11, 'Cabinet'),
  }))
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
}

async function openSheet(child: number): Promise<HTMLElement> {
  open()
  fireEvent.contextMenu(await button('Cabinet'))
  const shown = await screen.findByRole('dialog', { name: 'Cabinet' }, { timeout: 3_000 })
  await within(shown).findByTestId(`child-${child}`, undefined, { timeout: 3_000 })
  return shown
}

const row = (shown: HTMLElement, id: number): HTMLElement =>
  within(shown).getByTestId(`child-${id}`)
const control = (shown: HTMLElement, id: number, name: string): HTMLButtonElement =>
  within(row(shown, id)).getByRole<HTMLButtonElement>('button', { name })
const sentTo = (): unknown[] => host.sent.map((one) => Reflect.get(Object(one.input), 'ref'))

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('a child that must not be switched', () => {
  it('is not switched while the hub is away', async () => {
    serve(lampOff(12, 'Shelf'))
    const shown = await openSheet(12)
    change({ status: 'offline' })
    await within(shown).findByRole('alert')
    expect(control(shown, 12, 'Shelf: Turn on').disabled).toBe(true)
  })

  it('has no control for who may only look', async () => {
    serve({ ...lampOff(12, 'Shelf'), primary: null, primaryGated: true, rowActions: [] })
    const shown = await openSheet(12)
    expect(within(row(shown, 12)).getAllByRole('button')).toHaveLength(1)
  })

  it('is not switched again while what came of a command is not known', async () => {
    serve(lampOff(12, 'Shelf'))
    answers(() => {
      throw commandError('unknown')
    })
    const shown = await openSheet(12)
    fireEvent.click(control(shown, 12, 'Shelf: Turn on'))
    await pause(100)
    expect(control(shown, 12, 'Shelf: Turn on').disabled).toBe(true)
  })
})

describe('a child that is asked about', () => {
  it('is a gate without a position slider: a button, asked before it moves', async () => {
    serve({ ...garage(12, 'Gate'), role: 'gate' })
    const shown = await openSheet(12)
    expect(within(row(shown, 12)).queryByRole('slider')).toBeNull()
    fireEvent.click(control(shown, 12, 'Open'))
    await within(shown).findByRole('heading', { name: 'Gate' })
    await pause()
    expect(host.sent).toHaveLength(0)
  })

  it('is an armed panel without a code', async () => {
    serve({ ...alarmHome(12), name: 'Panel' })
    const shown = await openSheet(12)
    fireEvent.click(control(shown, 12, 'Disarm'))
    await within(shown).findByRole('heading', { name: 'Panel' })
    await pause()
    expect(host.sent).toHaveLength(0)
  })

  it('is another one after a child was looked at and left', async () => {
    serve(lampOff(12, 'Shelf'), lockLocked(13, 'Safe'))
    const shown = await openSheet(13)
    fireEvent.click(within(row(shown, 12)).getByRole('button', { name: /^Shelf, / }))
    const child = await screen.findByRole('dialog', { name: 'Shelf' })
    fireEvent.click(within(child).getByRole('button', { name: 'Back to Cabinet' }))
    await screen.findByRole('dialog', { name: 'Cabinet' })
    fireEvent.click(control(shown, 13, 'Unlock'))
    await within(shown).findByRole('heading', { name: 'Safe' })
    await yes('Unlock')
    await pause()
    expect(sentTo()).toEqual([{ kind: 'device', deviceId: 13 }])
  })
})

describe('the chart of a sheet after a question', () => {
  it('keeps the period and the reading that were chosen', async () => {
    serve(lockLocked(13, 'Safe'))
    host.answers.set('deviceHistory.listSeries', () => [
      series('addon:x/temp', 'Temperature'),
      series('addon:x/hum', 'Humidity'),
    ])
    host.answers.set('deviceHistory.query', () => ({
      resolution: '5m',
      truncated: false,
      series: [],
    }))
    const shown = await openSheet(13)
    const pressed = (name: string): string | null =>
      within(shown).getByRole('button', { name }).getAttribute('aria-pressed')
    fireEvent.click(within(shown).getByRole('button', { name: 'Chart and details' }))
    fireEvent.click(await within(shown).findByRole('button', { name: 'Week' }))
    fireEvent.click(within(shown).getByRole('button', { name: 'Humidity' }))
    fireEvent.click(control(shown, 13, 'Unlock'))
    fireEvent.click(await within(shown).findByRole('button', { name: 'Cancel' }))
    await within(shown).findByRole('button', { name: 'Week' })
    expect(pressed('Week')).toBe('true')
    expect(pressed('Humidity')).toBe('true')
  })
})
