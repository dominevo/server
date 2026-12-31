/** The second value of a one-cell tile (planning#1696). */
import type { DeviceTile } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { tile, text } from '../../dashboards/__fixtures__/tiles'
import type { TileRead } from '../../dashboards/data/page-tiles'
import App from '../index'
import type { MapContext } from '../map/context'
import { mapWidget } from '../map/widget'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

const PLUG = 1
const METER = 2

const plug = (over: Partial<DeviceTile> = {}): DeviceTile =>
  tile(PLUG, {
    name: 'Iron',
    state: 'on',
    stateText: text('On'),
    value: text('84 W'),
    ...over,
  })

const meter = (over: Partial<DeviceTile> = {}): DeviceTile =>
  tile(METER, {
    name: 'Meter',
    kind: 'sensor-measurement',
    role: 'power',
    state: 'on',
    stateText: text('96 W'),
    ...over,
  })

const plain = widget('widget001', 'device-tile', [PLUG])
const withSecond = { ...plain, second: { device: METER } }

interface Said {
  readonly state: string
  readonly value: string
}

function readingOf(
  main: DeviceTile,
  other: TileRead,
  over: Partial<MapContext> = {},
): Said | undefined {
  const context: MapContext = {
    widget: withSecond,
    size: { w: 1, h: 1 },
    text: (key) => key,
    language: 'en',
    stale: false,
    ...over,
  }
  const drawn = mapWidget(context, {
    tileOf: (id) => (id === PLUG ? { status: 'ok', tile: main } : other),
    room: { status: 'nothing' },
    trend: null,
  })
  return drawn.kind === 'base' || drawn.kind === 'lock' ? drawn.data.reading : undefined
}

const read = (one: DeviceTile): TileRead => ({ status: 'ok', tile: one })

describe('what the second value is', () => {
  it('is the reading of the second device beside the state of the first', () => {
    expect(readingOf(plug(), read(meter()))).toEqual({ state: 'On', value: '96 W' })
  })

  it('is the value of the tile itself where no second device is set', () => {
    expect(readingOf(plug(), read(meter()), { widget: plain })).toEqual({
      state: 'On',
      value: '84 W',
    })
  })

  it('is nothing where the tile has a value and no word for its state, or no number', () => {
    const own = { widget: plain }
    expect(readingOf(plug({ stateText: text('—') }), read(meter()), own)).toBeUndefined()
    expect(readingOf(plug({ value: null }), read(meter()), own)).toBeUndefined()
    expect(readingOf(plug({ value: text('Warm') }), read(meter()), own)).toBeUndefined()
  })

  it.each<[string, TileRead]>([
    ['being read', { status: 'pending' }],
    ['not read', { status: 'failed' }],
    ['gone', { status: 'gone' }],
    ['offline', read(meter({ state: 'offline' }))],
    ['unknown', read(meter({ state: 'unknown' }))],
  ])('leaves out a second device %s, and shows no other number in its place', (_what, other) => {
    expect(readingOf(plug(), other)).toBeUndefined()
  })

  it('leaves out a second value from before', () => {
    expect(readingOf(plug(), read(meter()), { stale: true })).toBeUndefined()
  })

  it('says nothing beside a device nobody can read', () => {
    expect(readingOf(plug({ state: 'offline' }), read(meter()))).toBeUndefined()
  })

  it('is only of one cell', () => {
    expect(readingOf(plug(), read(meter()), { size: { w: 2, h: 1 } })).toBeUndefined()
  })
})

function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>,
  )
}

const drawnLine = (): string =>
  screen.getByTestId('reading-line').firstElementChild?.textContent ?? ''
const label = (): string =>
  screen.getByRole('button', { name: /^Iron,/ }).getAttribute('aria-label') ?? ''

describe('a one-cell tile with a second value', () => {
  beforeEach(() => {
    resetHost()
    host.widths.set('reading-line', 80)
  })
  afterEach(cleanup)

  const served = (needed: number) => {
    host.widths.set('reading-measure', needed)
    const hub = servePage([plug()], [withSecond], { w: 1, h: 1 })
    hub.tiles.set(METER, meter())
    open()
    return hub
  }

  it('asks for the second device with the page and says both on one line', async () => {
    const hub = served(60)
    await waitFor(() => expect(drawnLine()).toBe('On 96 W'))
    expect(hub.asked).toContain(METER)
    expect(label()).toBe('Iron, On, 96 W')
  })

  it('keeps what was drawn before where both do not fit, and cuts no number', async () => {
    served(90)
    await waitFor(() => expect(label()).toBe('Iron, On, 96 W'))
    expect(drawnLine()).toBe('84 W')
  })
})
