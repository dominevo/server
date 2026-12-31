// @vitest-environment jsdom
/** Each thing that keeps a sheet from sending or from staying, proved on its own. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailOf, lampDetail, slider } from '../../dashboards/__fixtures__/details'
import { dimmerOn } from '../../dashboards/__fixtures__/controls'
import { lampOn, offline } from '../../dashboards/__fixtures__/tiles'
import App from '../index'
import { answers, button, dialog, ok, open, pause } from './command-screen'
import { change, commandError, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { againWidget, type PageHub, servePage } from './page-hub'

const sheet = (name: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name }, { timeout: 3_000 })
const hold = async (name: string): Promise<void> => {
  fireEvent.contextMenu(await button(name))
}
const gone = (): Promise<void> =>
  waitFor(() => expect(dialog()).toBeNull(), { timeout: 3_000 })

const serveLamp = (detail = lampDetail(1)): PageHub => {
  const hub = servePage([detail.tile, lampOn(2, 'Shelf')])
  host.answers.set('deviceTiles.getDetail', () => ({ unchanged: false, revision: 'r', detail }))
  answers(() => ok())
  host.commands.set('deviceTiles.runControl', () => ok())
  return hub
}

const openLamp = async (): Promise<HTMLElement> => {
  open()
  await hold('Lamp')
  const shown = await sheet('Lamp')
  await within(shown).findByRole('button', { name: 'Candle' })
  return shown
}

const disabled = (shown: HTMLElement, name: string): boolean =>
  within(shown).getByRole<HTMLButtonElement>('button', { name }).disabled

beforeEach(() => resetHost())
afterEach(() => cleanup())

describe('the guards of a device sheet', () => {
  it('stays on its own device when another is held', async () => {
    serveLamp()
    await openLamp()
    await hold('Shelf')
    await pause()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(dialog()?.getAttribute('aria-label')).toBe('Lamp')
  })

  it('does not come back when its device does', async () => {
    const hub = serveLamp()
    await openLamp()
    const tile = hub.tiles.get(1)
    if (!tile) throw new Error('no lamp')
    hub.tiles.delete(1)
    fireDeviceChange(1)
    await gone()
    hub.tiles.set(1, tile)
    fireDeviceChange(1)
    await button('Lamp')
    expect(dialog()).toBeNull()
  })

  it('does not come back when the app is looked at again', async () => {
    serveLamp()
    await openLamp()
    change({ frameActive: false })
    await gone()
    change({ frameActive: true })
    await pause(100)
    expect(dialog()).toBeNull()
  })

  it('does not follow to another page', async () => {
    const hub = serveLamp()
    // The same devices: their tiles are already read, so only the page change closes the sheet.
    hub.more = [againWidget(1), againWidget(2)]
    await openLamp()
    fireEvent.click(screen.getByRole('tab', { name: 'Upstairs' }))
    await button('Lamp')
    await pause(100)
    expect(dialog()).toBeNull()
  })

  it('disables every control while the hub is away', async () => {
    serveLamp()
    const shown = await openLamp()
    change({ status: 'offline' })
    await waitFor(() => expect(disabled(shown, 'Candle')).toBe(true))
    expect(disabled(shown, 'Turn off')).toBe(true)
  })

  it('disables every control of a device that cannot be reached', async () => {
    const detail = { ...lampDetail(1), tile: offline(1, 'Lamp') }
    serveLamp(detail)
    const shown = await openLamp()
    expect(disabled(shown, 'Candle')).toBe(true)
  })

  it('disables every control while a command of the device is on its way', async () => {
    serveLamp()
    host.commands.set('deviceTiles.runControl', () => new Promise(() => {}))
    const shown = await openLamp()
    fireEvent.click(within(shown).getByRole('button', { name: 'Candle' }))
    await waitFor(() => expect(disabled(shown, 'Turn off')).toBe(true))
    expect(disabled(shown, 'Candle')).toBe(true)
  })

  it('draws no control for who may only look, whatever the detail carries', async () => {
    const full = lampDetail(1)
    serveLamp({
      ...full,
      tile: { ...full.tile, primary: null, primaryGated: true, rowActions: [] },
    })
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await within(shown).findByText('Energy today · 0.4 kWh')
    expect(within(shown).queryByRole('button', { name: 'Candle' })).toBeNull()
    expect(within(shown).queryByTestId('sheet-level')).toBeNull()
  })

  it('takes a long press on a level for itself: the lift sends nothing', async () => {
    const detail = detailOf(dimmerOn(1), {
      rows: [],
    })
    serveLamp(detail)
    open()
    const tile = await button('Lamp')
    fireEvent.pointerDown(tile, { clientX: 10, clientY: 0 })
    fireEvent.pointerMove(tile, { clientX: 30, clientY: 0 })
    fireEvent.contextMenu(tile)
    fireEvent.pointerMove(tile, { clientX: 60, clientY: 0 })
    fireEvent.pointerUp(tile, { clientX: 60, clientY: 0 })
    await pause(100)
    expect(host.attempts).toHaveLength(0)
    await sheet('Lamp')
  })

  it('reads no history', async () => {
    serveLamp()
    await openLamp()
    const before = host.calls.length
    await pause(200)
    expect(host.calls.slice(before).filter((one) => one.startsWith('deviceHistory'))).toEqual([])
  })

  it('settles with thirty rows: one read, and then nothing is drawn again', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      id: `member${i}`,
      icon: 'lightbulb' as const,
      label: null,
      status: null,
      pills: [],
      controls: [slider(`member${i}.level`, `Member ${i}`, 50)],
    }))
    serveLamp(detailOf(lampOn(1), { rows }))
    let commits = 0
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queries}>
        <Profiler id="app" onRender={() => void (commits += 1)}>
          <App />
        </Profiler>
      </QueryClientProvider>,
    )
    await hold('Lamp')
    const shown = await sheet('Lamp')
    await waitFor(() => expect(within(shown).getAllByTestId('sheet-level')).toHaveLength(30))
    await pause(200)
    const settled = commits
    await act(async () => new Promise((done) => setTimeout(done, 300)))
    expect(commits).toBe(settled)
    expect(host.calls.filter((one) => one === 'deviceTiles.getDetail')).toHaveLength(1)
  })

  it('sends again from the sheet what did not run, once', async () => {
    serveLamp()
    let tries = 0
    host.commands.set('deviceTiles.runControl', () => {
      tries += 1
      if (tries === 1) throw commandError('refused', 'BAD_REQUEST')
      return ok()
    })
    const shown = await openLamp()
    fireEvent.click(within(shown).getByRole('button', { name: 'Candle' }))
    fireEvent.click(await within(shown).findByRole('button', { name: 'Retry' }))
    await pause()
    expect(host.sent).toHaveLength(2)
    expect(within(shown).queryByTestId('command-note')).toBeNull()
  })

  it('reads the detail again when it could not be read', async () => {
    serveLamp()
    let reads = 0
    host.answers.set('deviceTiles.getDetail', () => {
      reads += 1
      if (reads === 1) throw new Error('boom')
      return { unchanged: false, revision: 'r', detail: lampDetail(1) }
    })
    open()
    await hold('Lamp')
    const shown = await sheet('Lamp')
    fireEvent.click(await within(shown).findByRole('button', { name: 'Retry' }))
    await within(shown).findByRole('button', { name: 'Candle' })
  })
})
