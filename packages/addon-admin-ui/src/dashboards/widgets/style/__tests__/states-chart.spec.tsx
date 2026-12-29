/** The chart of a device that is in one state or another, and of a reading chosen for it. */
import type { DeviceTile } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { lockLocked, lockUnknown } from '../../../__fixtures__/tiles'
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

async function draw(seriesKey?: string, tile: DeviceTile = lockLocked(1)): Promise<void> {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <PageTilesContext.Provider value={PAGE}>
          <ChartForm
            tile={tile}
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

describe('the state it is in', () => {
  /** The history is read again only every few minutes: this one ends before the door was locked. */
  const lagging = (): void => {
    const point = (ago: number, state: string) => ({
      t: Date.now() - ago,
      count: 1,
      min: null,
      max: null,
      mean: null,
      twMean: null,
      last: null,
      state,
    })
    hub.points.mockResolvedValue({
      resolution: 'raw',
      series: [
        {
          scope: '',
          points: [point(7_200_000, 'locked'), point(3_600_000, 'unlocked')],
          before: null,
        },
      ],
    })
  }

  it('is the one the tile says now, never the last one of its history', async () => {
    lagging()
    await draw()
    expect(screen.getByText('Locked', { selector: 'p,span,div' })).toBeInTheDocument()
    expect(screen.queryByText('Unlocked', { selector: 'p' })).toBeNull()
  })

  it('is unknown when the tile does not know it, whatever its history ends with', async () => {
    lagging()
    await draw(undefined, lockUnknown(1))
    expect(screen.getByText(/unknown/i)).toBeInTheDocument()
    expect(screen.queryByText('Unlocked', { selector: 'p' })).toBeNull()
  })

  it('of a chosen reading is not said: nothing live has it', async () => {
    lagging()
    await draw(STATE.key)
    expect(document.body.textContent).not.toContain(': Unlocked')
  })
})

it('of a device whose readings were not read says so, and does not ask for them for ever', async () => {
  hub.series.mockRejectedValue(new Error('not now'))
  await draw()
  await act(async () => void (await new Promise((r) => setTimeout(r, 200))))
  expect(hub.series.mock.calls.length).toBeLessThan(4)
  expect(screen.getByText('Locked')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
})
