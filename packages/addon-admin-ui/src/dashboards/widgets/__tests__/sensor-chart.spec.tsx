/** The chart of a reading, for a person who is not an administrator. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { reading, text, tile as tileOf } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetFields } from '../../edit/WidgetFields'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ listSeries: vi.fn(), query: vi.fn() }))
const person = personClient({
  'deviceHistory.listSeries': hub.listSeries,
  'deviceHistory.query': hub.query,
})
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => person.client,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))

const SERIES = {
  key: 'cap:temperature-sensor.temperature',
  scope: '',
  kind: 'gauge',
  unit: '°C',
  values: null,
  displayName: 'Temperature',
  source: 'cap',
}
/** By its key it comes before every reading of a sensor. */
const BATTERY = { ...SERIES, key: 'cap:battery.level', unit: '%', displayName: 'Battery level' }
const BATHROOM = reading(101, 'temperature', 'Bathroom', '21°')
const nothing = (): void => undefined

function draw(config = {}, size = { w: 4, h: 2 }, tile = BATHROOM, stale = false) {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale,
    connected: true,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <PageTilesContext.Provider value={page}>
          <WidgetCell widget={widget('chart001', 'sensor-chart', [101], config)} size={size} />
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  hub.listSeries.mockReset().mockResolvedValue([SERIES])
  hub.query.mockReset().mockImplementation(async ({ from }: { readonly from: number }) => ({
    resolution: 'raw',
    series: [
      {
        scope: '',
        before: null,
        points: [1, 2, 3].map((one) => ({
          t: from + one * 3_600_000,
          count: 1,
          min: one,
          max: one,
          mean: one,
          twMean: one,
          last: one,
        })),
      },
    ],
  }))
})
afterEach(() => {
  cleanup()
  expect(person.refused).toEqual([])
})

it('draws the day', async () => {
  draw()
  expect(await screen.findByRole('img', { name: /Bathroom/ })).toBeTruthy()
  expect(hub.query.mock.calls[0]?.[0]).toMatchObject({ deviceId: 101, key: SERIES.key })
})

it('tells what is refused, what failed and what is not kept apart', async () => {
  hub.listSeries.mockRejectedValue(forbidden())
  draw()
  expect(await screen.findByText('The history is not available to you.')).toBeTruthy()
  cleanup()
  hub.listSeries.mockRejectedValue(new Error('no answer'))
  draw()
  expect(await screen.findByText('The history could not be read.')).toBeTruthy()
  cleanup()
  hub.listSeries.mockResolvedValue([SERIES])
  hub.query.mockRejectedValue(new Error('no answer'))
  draw()
  expect(await screen.findByText('The history could not be read.')).toBeTruthy()
  cleanup()
  hub.listSeries.mockResolvedValue([])
  draw()
  expect(await screen.findByText('No history is kept for this reading.')).toBeTruthy()
})

const HOUR_MS = 3_600_000
const TWO_WIDE = { w: 2, h: 2 }

/** What the hub kept: each point by its hour in the day. */
const kept = (points: readonly (readonly [hour: number, value: number])[], before?: number) =>
  hub.query.mockImplementation(async ({ from }: { readonly from: number }) => ({
    resolution: 'raw',
    series: [
      {
        scope: '',
        before: before === undefined ? null : { t: from - HOUR_MS, value: before, state: null },
        points: points.map(([hour, v]) => ({
          t: from + hour * HOUR_MS,
          count: 1,
          min: v,
          max: v,
          mean: v,
          twMean: v,
          last: v,
        })),
      },
    ],
  }))

it('says the lowest and the highest of the day beside the value of the tile', async () => {
  kept([
    [2, 18.5],
    [9, 22],
    [20, 21],
  ])
  draw()
  expect(await screen.findByText('Last 24 hours, 18.5° to 22°')).toBeTruthy()
  expect(screen.getByText('21°')).toBeTruthy()
})

it('counts the value the day opened with, and says no range of a day with nothing in it', async () => {
  kept([[9, 22]], 17)
  draw()
  expect(await screen.findByText('Last 24 hours, 17° to 22°')).toBeTruthy()
  cleanup()
  kept([], 17)
  draw()
  expect(await screen.findByText('Nothing recorded in the last 24 hours')).toBeTruthy()
  expect(screen.queryByText(/17/)).toBeNull()
})

it('in two columns says what it measures, over its value', async () => {
  hub.listSeries.mockResolvedValue([
    { ...SERIES, key: 'cap:humidity-sensor.humidity', displayName: 'From the hub', unit: '%' },
  ])
  draw({}, TWO_WIDE, reading(101, 'humidity', 'Bathroom', '58%'))
  expect(await screen.findByText('Humidity')).toBeTruthy()
  expect(screen.getByText('58%')).toBeTruthy()
})

it('reads a chosen reading from its own history, not from the tile', async () => {
  const pressure = { ...SERIES, key: 'pressure', displayName: 'Pressure', unit: 'bar' }
  hub.listSeries.mockResolvedValue([SERIES, pressure])
  kept([[9, 1.5]])
  draw({ series: 'pressure' })
  expect(await screen.findByText('Pressure in 24 hours, 1.5 bar')).toBeTruthy()
  expect(screen.getByText('1.5 bar')).toBeTruthy()
  expect(screen.queryByText('21°')).toBeNull()
})

it('does not write a number for a value nobody knows', async () => {
  draw({}, TWO_WIDE, { ...BATHROOM, state: 'unknown' })
  expect(screen.getByText('Unknown')).toBeTruthy()
  expect(screen.getByText('—')).toBeTruthy()
  // What was recorded is still true.
  expect(await screen.findByRole('img', { name: /Bathroom/ })).toBeTruthy()
})

it('of a sensor with a battery draws the reading its value is of', async () => {
  hub.listSeries.mockResolvedValue([BATTERY, SERIES])
  kept([[9, 18.5]])
  draw({}, { w: 4, h: 2 }, { ...BATHROOM, value: text('21.4 °C') })
  expect(await screen.findByText('Last 24 hours, 18.5° to 21.4°')).toBeTruthy()
  expect(hub.query.mock.calls.map(([asked]) => asked.key)).toEqual([SERIES.key])
})

it('names another reading, and gives no range of it beside the value', async () => {
  hub.listSeries.mockResolvedValue([BATTERY])
  kept([
    [2, 80],
    [9, 90],
  ])
  draw()
  expect(await screen.findByText('Chart: Battery')).toBeTruthy()
  expect(screen.getByText('21°')).toBeTruthy()
  expect(screen.queryByText(/80|90/)).toBeNull()
  cleanup()
  draw({}, TWO_WIDE)
  expect(await screen.findByText('Chart: Battery')).toBeTruthy()
  cleanup()
  // In one row the value would stand on the line of the battery.
  draw({}, { w: 4, h: 1 })
  expect(await screen.findByText('Chart: Battery')).toBeTruthy()
  expect(screen.queryByText('21°')).toBeNull()
})

it('does not take a value somebody chose for the reading of the sensor', async () => {
  draw({}, { w: 4, h: 2 }, { ...BATHROOM, value: text('58 %') })
  expect(await screen.findByText('Chart: Temperature')).toBeTruthy()
  expect(screen.getByText('58 %')).toBeTruthy()
})

it('counts the value of now in the range, unless it is an old one', async () => {
  kept([
    [2, 18.5],
    [9, 20],
  ])
  draw()
  expect(await screen.findByText('Last 24 hours, 18.5° to 21°')).toBeTruthy()
  cleanup()
  draw({}, { w: 4, h: 2 }, BATHROOM, true)
  expect(await screen.findByText('Last 24 hours, 18.5° to 20°')).toBeTruthy()
})

it.each([
  { w: 4, h: 2 },
  { w: 6, h: 2 },
  TWO_WIDE,
])('says the state of a door in %o, as its tile does', async (size) => {
  hub.listSeries.mockResolvedValue([])
  const door = tileOf(101, {
    kind: 'sensor-binary',
    role: 'contact',
    state: 'closed',
    name: 'Door',
    stateText: text('Closed'),
  })
  draw({}, size, door)
  expect(screen.getByText('Closed')).toBeTruthy()
  expect(screen.queryByText('State unknown')).toBeNull()
  expect(await screen.findByText('No history is kept for this reading.')).toBeTruthy()
  cleanup()
  draw({}, size, { ...door, state: 'unknown' })
  expect(screen.getByText(size.w === 2 ? 'Unknown' : 'State unknown')).toBeTruthy()
})

it('asks again when it is pressed after a failure', async () => {
  hub.query.mockRejectedValue(new Error('no answer'))
  draw()
  const again = await screen.findByRole('button', { name: 'Retry' })
  kept([[9, 21]])
  fireEvent.click(again)
  expect(await screen.findByText('Last 24 hours, 21°')).toBeTruthy()
})

it('its reading is chosen by whoever sees the device', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WidgetFields
        widget={widget('chart001', 'sensor-chart', [101])}
        size={{ w: 4, h: 2 }}
        callerId="bob"
        onChange={nothing}
      />
    </QueryClientProvider>,
  )
  await waitFor(() => expect(hub.listSeries).toHaveBeenCalledWith({ deviceId: 101 }, undefined))
  fireEvent.click(screen.getByRole('combobox', { name: 'Reading' }))
  expect(await screen.findByText('Temperature')).toBeTruthy()
})
