/** A real page of a dashboard, drawn with the tiles and kept current, sending nothing. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { camera, lampOff, lampOn, reading, tile } from '../../dashboards/__fixtures__/tiles'
import App from '../index'
import type * as Base from '../tiles/BaseTile'
import { change, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, servePage } from './page-hub'

/** How often each tile of the plain kind was drawn, by its name. */
const drawn = vi.hoisted(() => new Map<string, number>())
vi.mock('../tiles/BaseTile', async (original) => {
  const real = await original<typeof Base>()
  return {
    ...real,
    BaseTile: (props: Parameters<typeof real.BaseTile>[0]) => {
      drawn.set(props.data.name, (drawn.get(props.data.name) ?? 0) + 1)
      return real.BaseTile(props)
    },
  }
})

beforeEach(() => {
  resetHost()
  drawn.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>,
  )
}

/** The tile that says `name` first: its label is the name, the line and what is amiss. */
const tileNamed = (name: string): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${name}($|, )`) })
const found = (name: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(`^${name}($|, )`) }, { timeout: 3_000 })
const label = (name: string): string => tileNamed(name).getAttribute('aria-label') ?? ''

/** A plain switch: a tile of the plain kind, at any width. */
const plug = (id: number, name: string, on = false) =>
  tile(id, {
    name,
    state: on ? 'on' : 'off',
    stateText: { key: 'k', params: {}, text: on ? 'On' : 'Off' },
  })

describe('a page of a dashboard on the phone', () => {
  it('draws each device as its tile, with the words of the hub', async () => {
    servePage([plug(1, 'Iron'), lampOn(2, 'Sofa')])
    open()

    await found('Iron')
    expect(label('Iron')).toBe('Iron, Off')
    expect(label('Sofa')).toContain('60%')
  })

  it('gives who may only look nothing to press, and never plays a camera by itself', async () => {
    servePage([{ ...plug(1, 'Iron'), primary: null, primaryGated: true }, camera(3, 'Yard')])
    open()

    await found('Iron')
    for (const name of ['Iron', 'Yard']) {
      const one = screen.getAllByRole('button', { name: new RegExp(`^${name}`) })[0]
      // A press opens the sheet, to be read, and sends nothing.
      if (one) fireEvent.click(one)
    }
    expect(host.attempts).toEqual([])
    expect(screen.getByTestId('picture').getAttribute('data-live')).toBe('never')
  })

  it('says a device removed from the hub is not there, without its last value', async () => {
    const hub = servePage([lampOn(2, 'Sofa')])
    open()
    await found('Sofa')

    hub.tiles.delete(2)
    act(() => fireDeviceChange(2))

    await found('Device')
    expect(label('Device')).toContain('Not available')
    expect(screen.queryByText('60%')).toBeNull()
  })

  it('draws no value for a device that has no state yet', async () => {
    servePage([{ ...lampOn(2, 'Sofa'), state: 'unknown' }])
    open()

    await found('Sofa')
    expect(label('Sofa')).toBe('Sofa, Unknown')
  })

  it('shows states as old while the hub is away, and current ones when it is back', async () => {
    const hub = servePage([plug(1, 'Iron', true)])
    open()
    await found('Iron')

    act(() => change({ status: 'offline' }))
    await waitFor(() => expect(label('Iron')).toBe('Iron, On, Old value'))
    expect(screen.getByText('Showing what was read before.')).toBeTruthy()

    hub.tiles.set(1, plug(1, 'Iron', false))
    act(() => change({ status: 'connected' }))
    await waitFor(() => expect(label('Iron')).toBe('Iron, Off'), { timeout: 3_000 })
  })

  it('names the main child of a container after the container', async () => {
    const hub = servePage([lampOn(3, 'Channel 1')])
    hub.containers = [{ id: 10, primaryChildId: 3, childIds: [3] }]
    hub.tiles.set(10, { ...lampOn(3, 'Living lights'), authority: 3 })
    open()

    await found('Living lights')
    expect(screen.queryByRole('button', { name: /^Channel 1/ })).toBeNull()
  })

  it('draws again only the tile whose device changed', async () => {
    const plugs = Array.from({ length: 60 }, (_, i) => plug(i + 1, `Plug ${i + 1}`))
    const hub = servePage(plugs)
    open()
    await found('Plug 60')
    await act(() => new Promise((done) => setTimeout(done, 50)))
    const before = new Map(drawn)

    hub.tiles.set(7, plug(7, 'Plug 7', true))
    act(() => fireDeviceChange(7))
    await waitFor(() => expect(label('Plug 7')).toBe('Plug 7, On'), { timeout: 3_000 })

    const again = [...drawn].filter(([name, times]) => times !== before.get(name))
    expect(again.map(([name]) => name)).toEqual(['Plug 7'])
  })

  it('keeps nothing of the previous person', async () => {
    servePage([plug(1, 'Iron of a')])
    const first = open()
    await found('Iron of a')
    first.unmount()

    act(() => change({ person: 'b' }))
    servePage([plug(1, 'Iron of b')])
    open()

    expect(screen.queryByRole('button', { name: /of a/ })).toBeNull()
    await found('Iron of b')
    expect(screen.queryByRole('button', { name: /of a/ })).toBeNull()
  })

  it('still draws what it can on a hub without a method', async () => {
    const hub = servePage(
      [plug(1, 'Iron')],
      [deviceWidget(1), widget('roomlights1', 'room-lights', [], { roomId: 'room1' })],
    )
    hub.room = [1]
    host.answers.delete('deviceTiles.listSections')
    open()

    await found('Iron')
    await found('Lights')
    await waitFor(() => expect(label('Lights')).toContain('newer hub'), { timeout: 3_000 })
  })

  it('draws a kind of widget it does not know as one that opens on the web page', async () => {
    const hub = servePage([], [widget('newkind1', 'hologram', [99])])
    open()

    await found('Widget')
    expect(label('Widget')).toContain('Opens on the web page')
    expect(hub.asked).not.toContain(99)
  })

  it('draws the lights of a room together', async () => {
    const hub = servePage(
      [lampOn(2, 'Sofa'), lampOff(3, 'Desk')],
      [widget('roomlights1', 'room-lights', [], { roomId: 'room1' })],
      { w: 4, h: 2 },
    )
    hub.room = [2, 3]
    open()

    await found('Sofa')
    expect(screen.getByText('On: 1')).toBeTruthy()
    expect(label('Desk')).toBe('Desk, Off')
  })

  it('reads nothing while the app is not looked at', async () => {
    servePage([plug(1, 'Iron'), reading(4, 'temperature', 'Hall', '21 °C')])
    vi.useFakeTimers({ shouldAdvanceTime: true })
    open()
    await found('Iron')

    act(() => change({ frameActive: false }))
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    const before = host.calls.length
    act(() => fireDeviceChange(1))
    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000))

    expect(host.calls.slice(before)).toEqual([])
  })

  it('fills a cell two rows high with the box of a tile that draws one row', async () => {
    servePage([plug(1, 'Iron')], undefined, { w: 2, h: 2 })
    open()

    const heights: unknown[] = []
    for (let box = (await found('Iron')).parentElement; box; box = box.parentElement) {
      const said: unknown = JSON.parse(box.getAttribute('data-box') ?? '{}').height
      if (typeof said === 'number') heights.push(said)
    }
    // Two rows and the gap between them: the box of the tile is as high as its cell, not one row.
    expect(heights[0]).toBe(2 * 82 + 10)
  })

  it('says a page without widgets is empty', async () => {
    servePage([])
    open()

    await screen.findByText('Nothing on this page.')
  })

  it('keeps a very long name whole for the reader, inside the cells of its tile', async () => {
    const name = 'The lamp standing behind the long sofa of the upstairs living room, left side'
    servePage([plug(1, name), plug(2, 'Iron')])
    open()

    await found('Iron')
    expect(label(name)).toBe(`${name}, Off`)
    expect(screen.getByTestId('cell-widget001').getAttribute('data-box')).toBe(
      screen.getByTestId('cell-widget002').getAttribute('data-box'),
    )
  })
})
