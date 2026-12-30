/** A press on a device of a dashboard: its detail over the page, for administrators as for everyone. */
import {
  ConfirmDialogProvider,
  DeviceQuickDetailProvider,
  useDeviceQuickDetailOpen,
} from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from '../../__fixtures__/in-host'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { lampDetail } from '../../__fixtures__/details'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import { DashboardsPortContext } from '../../data/use-dashboards'
import { DashboardPage } from '../DashboardPage'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted(() => ({ isAdmin: false, getTiles: vi.fn(), getDetail: vi.fn() }))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: hub.isAdmin } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: { getTiles: { query: hub.getTiles }, getDetail: { query: hub.getDetail } },
  }),
  useLiveEvent: () => undefined,
  useOptionalWidgetRegistry: () => null,
}))

// A card of the library that opens the device of its own accord.
vi.mock('../../widgets/DeviceCardWidget', () => ({
  WholeCard: () => null,
  DeviceCardWidget: () => {
    const openDevice = useDeviceQuickDetailOpen()
    return (
      <button type="button" onClick={() => openDevice?.(101)}>
        Workload
      </button>
    )
  },
}))

const openCard = vi.fn()

async function open(widgetId = 'device-tile', pressed = 'Open the card of Lamp'): Promise<void> {
  const reach = new Map([[101, { level: 'command', camera: true, chart: true }]] as const)
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', reach }] })
  const made = await port.create({
    title: 'Home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [
          { id: 'kitchen1', title: 'Kitchen', widgets: [widget('tilelamp', widgetId, [101])] },
        ],
        layouts: {
          desktop: { sections: [pos('kitchen1', 0, 0, 12, at('tilelamp', 0, 0, 3, 1))] },
        },
      },
    ],
  })
  if (made.status !== 'saved') throw new Error(made.code)
  window.history.replaceState(null, '', `/dashboard/${made.dashboard.id}`)
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DashboardsPortContext.Provider value={port}>
        <ConfirmDialogProvider>
          <BrowserRouter>
            <DeviceQuickDetailProvider open={openCard}>
              <Routes>
                <Route path="/dashboard/:id" element={<DashboardPage base="/dashboard" />} />
              </Routes>
            </DeviceQuickDetailProvider>
          </BrowserRouter>
        </ConfirmDialogProvider>
      </DashboardsPortContext.Provider>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: pressed }))
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1400, 900),
  )
  hub.getTiles.mockResolvedValue({ unchanged: false, tiles: [lampOn(101)], revision: 'r1' })
  hub.getDetail.mockResolvedValue({ unchanged: false, detail: lampDetail(101), revision: 'r1' })
  openCard.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  hub.getDetail.mockReset()
})

it.each([
  ['a person', false],
  ['an administrator', true],
] as const)('opens the detail for %s, and Back closes it on the same page', async (_who, isAdmin) => {
  hub.isAdmin = isAdmin
  await open()
  const sheet = await screen.findByRole('dialog')
  settlePrompt()
  expect(await within(sheet).findByRole('slider', { name: 'Brightness' })).toBeTruthy()
  expect(openCard).not.toHaveBeenCalled()
  const { pathname, search } = window.location
  expect(search).toBe('?detail=101')
  act(() => window.history.back())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.pathname).toBe(pathname)
  expect(screen.getByText('Lamp')).toBeTruthy()
})

it('opens the detail, not the card of the admin, from a card of the library', async () => {
  hub.isAdmin = true
  await open('device-card', 'Workload')
  expect(await screen.findByRole('dialog')).toBeTruthy()
  expect(window.location.search).toBe('?detail=101')
  expect(openCard).not.toHaveBeenCalled()
})
