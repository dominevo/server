/**
 * DeviceDetail — the header names the integration that CREATED the device,
 * not the addon that SERVES it.
 *
 * Live case: "Porch (composto)" is served by `composer` but belongs to
 * Blocks (`integrationId: int_0024`, addonId `core-blocks`). The old
 * `integrations.getByAddonId(device.addonId)` path labelled the breadcrumb
 * "composer" and linked nowhere.
 */

import { EventCategory } from '@dominevo/types'
import { ConfirmDialogProvider, LIVE_REFRESH_SAFETY_NET_MS } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const BLOCKS = {
  id: 'int_0024',
  addonId: 'core-blocks',
  name: 'Blocks',
  enabled: true,
  processState: 'running',
}

const DEVICE = {
  id: 4603,
  name: 'Porch (composto)',
  stableId: 'composed-porch',
  addonId: 'composer',
  integrationId: 'int_0024',
  type: 'generic',
  online: true,
  disabled: false,
  parentDeviceId: null,
  features: [],
}

const integrationState = vi.hoisted(() => ({ answered: true }))
const historyState = vi.hoisted(() => ({ series: [] as readonly { readonly key: string }[] }))
// What the page asks of the live-refresh hook, and the options of its `getDevice` reads.
const live = vi.hoisted(() => {
  const getDeviceOptions: unknown[] = []
  return {
    getDeviceOptions,
    invalidation: vi.fn(
      (_path: readonly unknown[], _categories: readonly string[], _options?: unknown) => ({
        pending: false,
        refreshNow: () => {},
      }),
    ),
  }
})

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const mutationStub = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  const emptyQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() })
  return {
    ...actual,
    useSystem: () => ({ trpcClient: {} }),
    useEventInvalidation: live.invalidation,
    useThemeMode: () => ({ resolvedMode: 'light' }),
    useDeviceManagerGetDevice: ({ deviceId }: { deviceId: number }, options?: unknown) => {
      live.getDeviceOptions.push(options)
      return {
        data: deviceId === DEVICE.id ? DEVICE : undefined,
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
      }
    },
    useDeviceManagerGetDeviceAggregate: emptyQuery,
    useDeviceManagerGetBindings: emptyQuery,
    useAddonsList: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
    useIntegrationsList: () => ({
      data: integrationState.answered ? [BLOCKS] : undefined,
      isLoading: !integrationState.answered,
      isError: false,
      refetch: vi.fn(),
    }),
    useDeviceManagerRemove: mutationStub,
    useDeviceManagerDisable: mutationStub,
    useDeviceManagerEnable: mutationStub,
    useRebootReboot: mutationStub,
    usePowerSourceGetStatus: emptyQuery,
    usePowerSourcePowerOn: mutationStub,
    usePowerSourcePowerOff: mutationStub,
    usePowerSourceForceRestart: mutationStub,
    useAddonsRestartAddon: mutationStub,
    useDeviceBattery: () => null,
    useDeviceCapabilityPresence: () => 'absent',
    useDeviceSeriesList: () => ({
      presence: 'present',
      list: { status: 'ok', data: historyState.series },
    }),
    DeviceHistoryView: () => <div>history-body</div>,
    useDeviceNetworkLink: () => null,
    useIsMobile: () => false,
    usePipelineOrchestratorGetPipelineAssignment: emptyQuery,
    usePipelineRunnerGetCameraMetrics: emptyQuery,
    useAudioMetricsGetCurrentSnapshot: emptyQuery,
  }
})

const moduleProps = vi.hoisted(() => ({
  current: null as { readonly showName?: boolean } | null,
}))
vi.mock('../../modules/device-detail', () => ({
  DeviceDetailModule: (props: { readonly showName?: boolean }) => {
    moduleProps.current = props
    return <div data-testid="device-module" />
  },
}))
vi.mock('../../hooks/useDevice', () => ({ useDeviceChildren: () => ({ data: [] }) }))
vi.mock('../../components/device/CameraFunctionSwitches', () => ({
  CameraFunctionSwitches: () => null,
}))
vi.mock('../../components/device/DeviceAdminLinkButton', () => ({
  DeviceAdminLinkButton: () => null,
}))
vi.mock('../../components/device/hero/HeroRegistry', () => ({ DeviceHero: () => null }))
vi.mock('../../components/device/PanelContent', () => ({
  EventsPanelContent: () => null,
  LogsPanelContent: () => null,
  ReplPanelContent: () => null,
  StatePanelContent: () => null,
  StreamPanelContent: () => null,
}))
vi.mock('../../components/device/tabs/OverviewTab', () => ({ OverviewTab: () => null }))
vi.mock('../../components/device/tabs/ConfigTab', () => ({ ConfigTab: () => null }))
vi.mock('../../components/device/tabs/DetectionPipelineTab', () => ({
  DetectionPipelineTab: () => null,
}))
vi.mock('../../components/device/tabs/DeviceAggregateSection', () => ({
  DeviceAggregateSection: () => null,
}))

const auth = vi.hoisted(() => ({ isAdmin: true }))
vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin: auth.isAdmin } }),
}))
vi.mock('../../components/device/customize/CustomizeTab', () => ({
  CustomizeTab: () => <div>customize-body</div>,
}))

const { DeviceDetailPage } = await import('../DeviceDetail')

function renderPage(entry = '/devices/4603'): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/devices/:deviceId" element={<DeviceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>
  )
}

describe('DeviceDetailPage — integration identity', () => {
  beforeEach(() => {
    integrationState.answered = true
    localStorage.clear()
  })

  it('shows and links Blocks for a device served by composer', () => {
    render(renderPage())
    expect(screen.getByText('Blocks')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open integration Blocks' })).toBeTruthy()
    expect(screen.queryByText('composer')).toBeNull()
  })

  it('while integrations.list is unanswered it renders unknown, not composer', () => {
    integrationState.answered = false
    render(renderPage())
    expect(screen.getByText('Loading integration…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /open integration/i })).toBeNull()
    expect(screen.queryByText('composer')).toBeNull()
  })
})

describe('DeviceDetailPage — live refresh instead of polling', () => {
  beforeEach(() => {
    integrationState.answered = true
    live.invalidation.mockClear()
    live.getDeviceOptions.length = 0
    localStorage.clear()
  })

  it('follows the events of THIS device for its record, with the safety net, and polls nothing', () => {
    render(renderPage())

    const record = live.invalidation.mock.calls.find(
      ([path]) => JSON.stringify(path) === JSON.stringify(['deviceManager', 'getDevice']),
    )
    if (record === undefined) throw new Error('getDevice is not followed by any event')
    const [, categories, options] = record
    expect(categories).toContain(EventCategory.DeviceSettingsUpdated)
    expect(categories).toContain(EventCategory.DeviceOffline)
    expect(options).toMatchObject({
      deviceId: DEVICE.id,
      input: { deviceId: DEVICE.id },
      enabled: true,
      safetyNetMs: LIVE_REFRESH_SAFETY_NET_MS,
    })

    expect(live.getDeviceOptions.length).toBeGreaterThan(0)
    for (const readOptions of live.getDeviceOptions) {
      expect(readOptions ?? {}).not.toHaveProperty('refetchInterval')
    }
  })
})

describe('DeviceDetailPage — gutter and card frame', () => {
  beforeEach(() => {
    integrationState.answered = true
    moduleProps.current = null
    localStorage.clear()
  })

  it('uses the page gutter and drops the card frame that repeats the name', () => {
    render(renderPage())
    const heading = screen.getByRole('heading', { name: 'Porch (composto)' })
    const header = heading.closest('div.border-b')
    expect(header?.className).toContain('px-2')
    expect(header?.className).toContain('sm:px-4')
    expect(header?.className.includes('px-6')).toBe(false)
    const hero = screen.getByTestId('device-module').parentElement
    expect(hero?.getAttribute('data-card-frame')).toBe('bare')
    expect(hero?.className).toContain('p-2')
    expect(hero?.className).toContain('sm:p-4')
    expect(moduleProps.current?.showName).toBe(false)
  })
})

describe('DeviceDetailPage — the Customize tab (D676)', () => {
  beforeEach(() => {
    integrationState.answered = true
    auth.isAdmin = true
    localStorage.clear()
  })

  it('?tab=customize renders the Customize body for an admin', () => {
    render(renderPage('/devices/4603?tab=customize'))
    expect(screen.getByText('customize-body')).toBeTruthy()
  })

  it('a non-admin is not given the tab, even by URL', () => {
    auth.isAdmin = false
    render(renderPage('/devices/4603?tab=customize'))
    expect(screen.queryByText('customize-body')).toBeNull()
  })
})

describe('DeviceDetailPage — the History tab (D899)', () => {
  beforeEach(() => {
    integrationState.answered = true
    auth.isAdmin = true
    historyState.series = []
    localStorage.clear()
  })

  it('a device whose history answered with no series is not offered an empty tab', () => {
    render(renderPage('/devices/4603?tab=history'))
    expect(screen.queryByText('history-body')).toBeNull()
  })

  it('a device with a recorded series opens its History', () => {
    historyState.series = [{ key: 'cap:switch.on' }]
    render(renderPage('/devices/4603?tab=history'))
    expect(screen.getByText('history-body')).toBeTruthy()
  })
})
