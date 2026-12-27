/** The chart of a reading, for a person who is not an administrator. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import { forbidden, personClient } from '../../__fixtures__/person-client'
import { reading } from '../../__fixtures__/tiles'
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
  key: 'temperature',
  scope: '',
  kind: 'gauge',
  unit: '°C',
  values: null,
  displayName: 'Temperature',
  source: 'cap',
}
const nothing = (): void => undefined

function draw(config = {}) {
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile: reading(101, 'temperature', 'Bathroom', '21°') }),
    stale: false,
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
          <WidgetCell
            widget={widget('chart001', 'sensor-chart', [101], config)}
            size={{ w: 4, h: 2 }}
          />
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
  expect(hub.query.mock.calls[0]?.[0]).toMatchObject({ deviceId: 101, key: 'temperature' })
})

it('tells what is refused, what failed and what is not kept apart', async () => {
  hub.listSeries.mockRejectedValue(forbidden())
  draw()
  expect(await screen.findByText('Not available')).toBeTruthy()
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
