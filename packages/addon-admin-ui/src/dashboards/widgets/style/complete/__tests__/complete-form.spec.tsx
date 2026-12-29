/** A device in the "Complete" style, drawn for an administrator, and what a press on it sends. */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider, loadIconGlyphs } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settlePrompt } from '../../../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'
import '../../../../../i18n'
import { colourDetail, dimmerOn, thermostat } from '../../../../__fixtures__/controls'
import { detailOf, lockDetail, offlineDetail } from '../../../../__fixtures__/details'
import { widget } from '../../../../__fixtures__/documents'
import { lockLocked, offline, text } from '../../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../../data/page-tiles'
import type { GridSize } from '../../../../model/layout'
import { WidgetCell } from '../../../WidgetCell'

const hub = vi.hoisted(() => ({
  detail: vi.fn(),
  tiles: vi.fn(),
  run: vi.fn(),
  control: vi.fn(),
  colour: vi.fn(),
  series: vi.fn(),
  points: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getDetail: { query: hub.detail },
      getTiles: { query: hub.tiles },
      run: { mutate: hub.run },
      runControl: { mutate: hub.control },
    },
    deviceManager: { getDevice: { query: async () => ({ features: ['light-color-rgb'] }) } },
    color: {
      getStatus: { query: async () => null },
      setColor: { mutate: hub.colour },
    },
    deviceHistory: { listSeries: { query: hub.series }, query: { query: hub.points } },
  }),
  useLiveEvent: () => undefined,
}))
vi.mock('../../../../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => ({ kind: 'connected' }),
}))
vi.mock('../../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'one', isAdmin: true } }),
}))
// Not measured: the room is that of the cells.
vi.mock('../../../use-element-size', () => ({
  useElementSize: () => ({ ref: () => undefined, size: null }),
}))
vi.mock('../../../../data/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const ONE: DashboardWidget = {
  ...widget('tile0001', 'device-tile', [1]),
  look: { style: 'full' },
}
const settled = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r))))

async function draw(tile: DeviceTile, detail: DeviceDetail | null, size: GridSize): Promise<void> {
  hub.tiles.mockResolvedValue({ tiles: [tile] })
  if (detail) hub.detail.mockResolvedValue({ unchanged: false, revision: 'one', detail })
  else hub.detail.mockRejectedValue(new Error('not now'))
  const nothing = (): void => undefined
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale: false,
    connected: true,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queries}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <PageTilesContext.Provider value={page}>
            <WidgetCell widget={ONE} size={size} />
          </PageTilesContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  await settled()
  await waitFor(() => expect(queries.isFetching()).toBe(0))
  await settled()
}

const partsShown = (): (string | null)[] =>
  [...document.querySelectorAll('[data-part]')].map((one) => one.getAttribute('data-part'))

beforeEach(() => {
  for (const one of Object.values(hub)) one.mockReset()
  hub.run.mockResolvedValue({ status: 'ok', pending: false })
  hub.control.mockResolvedValue({ status: 'ok', pending: false })
  hub.colour.mockResolvedValue(undefined)
  hub.series.mockResolvedValue([])
})
afterEach(cleanup)

describe('a light', () => {
  it('is one surface: its name, its state and its switch over its controls', async () => {
    await draw(dimmerOn(1), colourDetail(1), { w: 4, h: 5 })
    expect(screen.getAllByRole('region')).toHaveLength(1)
    expect(screen.getByRole('switch', { name: 'Power' })).toBeChecked()
    expect(partsShown().slice(0, 3)).toEqual(['brightness.level', 'white', 'colours'])
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('sends a colour to the light', async () => {
    await draw(dimmerOn(1), colourDetail(1), { w: 4, h: 5 })
    const [first] = screen.getAllByRole('button', { name: /^RGB/ })
    if (first) fireEvent.click(first)
    await settled()
    expect(hub.colour.mock.lastCall?.[0]).toMatchObject({ deviceId: 1, color: { mode: 'rgb' } })
  })

  it('takes one colour at a time, and ends on the last one pressed', async () => {
    const answers: (() => void)[] = []
    hub.colour.mockImplementation(() => new Promise<void>((done) => answers.push(done)))
    await draw(dimmerOn(1), colourDetail(1), { w: 4, h: 5 })
    const swatches = screen.getAllByRole('button', { name: /^RGB/ })
    for (const one of swatches.slice(0, 3)) fireEvent.click(one)
    await settled()
    // The second press waits for the light, and the third takes its place.
    expect(hub.colour).toHaveBeenCalledTimes(1)
    answers[0]?.()
    await settled()
    expect(hub.colour).toHaveBeenCalledTimes(2)
    answers[1]?.()
    await settled()
    expect(hub.colour).toHaveBeenCalledTimes(2)
    const { r, g, b } = hub.colour.mock.lastCall?.[0].color.rgb
    expect(`RGB ${r} ${g} ${b}`).toBe(swatches[2]?.getAttribute('aria-label'))
  })

  it('still ends on the last one when the one before was not set', async () => {
    let refuse: (error: Error) => void = () => undefined
    hub.colour.mockImplementationOnce(() => new Promise<void>((_, no) => (refuse = no)))
    await draw(dimmerOn(1), colourDetail(1), { w: 4, h: 5 })
    const [first, second] = screen.getAllByRole('button', { name: /^RGB/ })
    if (first) fireEvent.click(first)
    if (second) fireEvent.click(second)
    await settled()
    refuse(new Error('not now'))
    await settled()
    expect(hub.colour).toHaveBeenCalledTimes(2)
  })

  it('goes off by its switch', async () => {
    await draw(dimmerOn(1), colourDetail(1), { w: 4, h: 5 })
    fireEvent.click(screen.getByRole('switch', { name: 'Power' }))
    await settled()
    expect(hub.run.mock.calls.length + hub.control.mock.calls.length).toBe(1)
  })
})

it('a lock asks before it opens', async () => {
  await draw(lockLocked(1), lockDetail(1), { w: 4, h: 4 })
  const [unlock] = screen.getAllByRole('button', { name: 'Unlock' })
  if (unlock) fireEvent.click(unlock)
  await settled()
  const dialog = screen.getByRole('dialog')
  expect(hub.run).not.toHaveBeenCalled()
  expect(hub.control).not.toHaveBeenCalled()
  settlePrompt()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }))
  await settled()
  expect(hub.run.mock.calls.length + hub.control.mock.calls.length).toBe(1)
})

it('one that is away says so with what it last said, and takes no command', async () => {
  await draw(offline(1), offlineDetail(1), { w: 4, h: 4 })
  expect(screen.getByRole('region').textContent).toMatch(/Not reachable, last known 25\s?%/)
  expect(screen.getByRole('slider')).toHaveAttribute('aria-disabled', 'true')
  for (const button of screen.queryAllByRole('button')) expect(button).toBeDisabled()
})

it('one whose detail was not read keeps its main commands, and can be read again', async () => {
  await draw(lockLocked(1), null, { w: 4, h: 4 })
  expect(screen.getAllByRole('button', { name: 'Unlock' }).length).toBeGreaterThan(0)
  const asked = hub.detail.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: /again/i }))
  await settled()
  expect(hub.detail.mock.calls.length).toBeGreaterThan(asked)
})

describe('its history', () => {
  it('that was not read says so and can be read again', async () => {
    hub.series.mockRejectedValue(new Error('not now'))
    await draw(lockLocked(1), lockDetail(1), { w: 4, h: 4 })
    const part = document.querySelector<HTMLElement>('[data-part^="history"]')
    if (!part) throw new Error('nothing is said of the history')
    const asked = hub.series.mock.calls.length
    fireEvent.click(within(part).getByRole('button', { name: /again/i }))
    await settled()
    expect(hub.series.mock.calls.length).toBeGreaterThan(asked)
  })

  it('that the hub does not keep is not mentioned', async () => {
    await draw(lockLocked(1), lockDetail(1), { w: 4, h: 4 })
    expect(document.querySelector('[data-part^="history"]')).toBeNull()
  })
})

describe('a switch among its controls', () => {
  const withToggle = (on: boolean | null): DeviceDetail =>
    detailOf(thermostat(1, 'heating'), {
      rows: [
        {
          id: 'lock',
          icon: 'lock',
          label: null,
          status: null,
          pills: [],
          controls: [{ kind: 'toggle', id: 'child-lock.toggle', label: text('Child lock'), on }],
        },
      ],
    })
  const press = (): HTMLElement => screen.getByRole('button', { name: 'Child lock' })

  it('is on or off, and neither while nobody knows', async () => {
    await loadIconGlyphs()
    const icons = new Map([
      [true, 'lucide-check'],
      [false, 'lucide-circle'],
      [null, 'lucide-circle-question-mark'],
    ])
    for (const [on, icon] of icons) {
      await draw(thermostat(1, 'heating'), withToggle(on), { w: 4, h: 5 })
      expect(press().getAttribute('aria-pressed')).toBe(on === null ? null : String(on))
      await waitFor(() => expect(press().querySelector(`svg.${icon}`)).not.toBeNull())
      cleanup()
    }
  })
})
