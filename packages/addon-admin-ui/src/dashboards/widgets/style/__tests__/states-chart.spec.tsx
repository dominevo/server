/** The chart of a device that is in one state or another, and of a reading chosen for it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { lockLocked } from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import { ChartForm } from '../ChartForm'

const hub = vi.hoisted(() => ({ series: vi.fn(), points: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceHistory: { listSeries: { query: hub.series }, query: { query: hub.points } },
  }),
  useLiveEvent: () => undefined,
}))
vi.mock('../../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'one' } }) }))
vi.mock('../../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../use-element-size', () => ({
  useElementSize: () => ({ ref: () => undefined, size: { width: 320, height: 120 } }),
}))

const nothing = (): void => undefined
const PAGE: PageTiles = {
  tileOf: () => ({ status: 'ok', tile: lockLocked(1) }),
  stale: false,
  connected: true,
  reload: nothing,
  replace: nothing,
  settle: nothing,
}
const seriesOf = (key: string, kind: 'gauge' | 'enum', unit: string | null) => ({
  key,
  scope: '',
  kind,
  unit,
  displayName: key,
  source: 'cap',
  values: kind === 'enum' ? ['locked', 'unlocked'] : null,
  firstTs: 0,
  lastTs: 0,
})
const STATE = seriesOf('cap:lock-control.state', 'enum', null)
const BATTERY = seriesOf('cap:battery.level', 'gauge', '%')

beforeEach(() => {
  hub.series.mockReset().mockResolvedValue([STATE, BATTERY])
  hub.points.mockReset().mockResolvedValue({ resolution: 'raw', series: [] })
})
afterEach(cleanup)

async function draw(seriesKey?: string): Promise<void> {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <PageTilesContext.Provider value={PAGE}>
          <ChartForm
            tile={lockLocked(1)}
            deviceId={1}
            seriesKey={seriesKey}
            name="Front door"
            look={undefined}
            size={{ w: 4, h: 2 }}
          />
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await act(async () => void (await new Promise((r) => setTimeout(r))))
  await waitFor(() => expect(queries.isFetching()).toBe(0))
}
const read = (): unknown[] => hub.points.mock.calls.map(([input]) => JSON.stringify(input))

it('is of the states of the lock when nothing was chosen', async () => {
  await draw()
  expect(screen.getByText('Front door')).toBeInTheDocument()
  expect(read().length).toBeGreaterThan(0)
  expect(read().every((one) => String(one).includes(STATE.key))).toBe(true)
})

it('is of its battery when that was chosen', async () => {
  await draw(BATTERY.key)
  expect(read().length).toBeGreaterThan(0)
  expect(read().every((one) => String(one).includes(BATTERY.key))).toBe(true)
})
