/**
 * DeviceDetailPage layout (planning#1009): two columns (hero and the Logs / REPL /
 * Events / State shortcuts on the left, tabs on the right), no Diagnostics tab, and
 * the breadcrumb is Integrations > Integration > Device, which also carries the
 * loading / missing integration state (D315).
 */

import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  location: 'Kitchen' as string | null,
  integrationId: 'int_0024',
}))
const BLOCKS = {
  id: 'int_0024',
  addonId: 'core-blocks',
  name: 'Blocks',
  enabled: true,
  processState: 'running',
}
const deviceRecord = () => ({
  id: 4603,
  name: 'Porch light',
  stableId: 'porch-light',
  addonId: 'composer',
  integrationId: state.integrationId,
  type: 'generic',
  online: true,
  disabled: false,
  parentDeviceId: null,
  location: state.location,
  features: [],
})
const DEVICE = { id: 4603 }
const integrationState = vi.hoisted(() => ({ answered: true }))
const historyState = vi.hoisted(() => ({ series: [] as readonly { readonly key: string }[] }))
const live = vi.hoisted(() => ({
  getDeviceOptions: [] as unknown[],
  invalidation: vi.fn(() => ({ pending: false, refreshNow: () => {} })),
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const mutationStub = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  })
  const emptyQuery = () => ({
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })
  return {
    ...actual,
    useSystem: () => ({ trpcClient: {} }),
    useEventInvalidation: live.invalidation,
    useThemeMode: () => ({ resolvedMode: 'light' }),
    useDeviceManagerGetDevice: ({ deviceId }: { deviceId: number }, options?: unknown) => {
      live.getDeviceOptions.push(options)
      return {
        data: deviceId === DEVICE.id ? deviceRecord() : undefined,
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
vi.mock('../../hooks/useDevice', () => ({
  useDeviceChildren: () => ({ data: [] }),
}))
vi.mock('../../components/device/CameraFunctionSwitches', () => ({
  CameraFunctionSwitches: () => null,
}))
vi.mock('../../components/device/DeviceAdminLinkButton', () => ({
  DeviceAdminLinkButton: () => null,
}))
vi.mock('../../components/device/hero/HeroRegistry', () => ({
  DeviceHero: () => null,
}))
vi.mock('../../components/device/PanelContent', () => ({
  EventsPanelContent: () => <div>events-body</div>,
  LogsPanelContent: () => <div>logs-body</div>,
  ReplPanelContent: () => <div>repl-body</div>,
  StatePanelContent: () => <div>state-body</div>,
  StreamPanelContent: () => null,
}))
vi.mock('../../components/device/tabs/OverviewTab', () => ({
  OverviewTab: () => <div>overview-body</div>,
}))
vi.mock('../../components/device/tabs/ConfigTab', () => ({
  ConfigTab: () => null,
}))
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
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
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

describe('DeviceDetailPage — two columns: hero and console panels beside the tabs', () => {
  beforeEach(() => {
    state.location = 'Kitchen'
    state.integrationId = 'int_0024'
    auth.isAdmin = true
    localStorage.clear()
  })

  it('opens on Overview with the Logs panel and the resize divider beside it', () => {
    render(renderPage())
    expect(screen.getByText('overview-body')).toBeTruthy()
    expect(screen.getByText('logs-body')).toBeTruthy()
    expect(screen.getByRole('separator')).toBeTruthy()
  })

  it('has no Diagnostics tab; the console shortcuts switch the panel', () => {
    render(renderPage())
    expect(screen.queryByRole('button', { name: 'Diagnostics' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'REPL' }))
    expect(screen.getByText('repl-body')).toBeTruthy()
    expect(screen.queryByText('logs-body')).toBeNull()
  })

  it('an old ?tab=diagnostics&sub=repl link still lands on the REPL, over Overview', () => {
    render(renderPage('/devices/4603?tab=diagnostics&sub=repl'))
    expect(screen.getByText('repl-body')).toBeTruthy()
    expect(screen.getByText('overview-body')).toBeTruthy()
  })

  it('an old ?tab=diagnostics link opens Logs', () => {
    render(renderPage('/devices/4603?tab=diagnostics'))
    expect(screen.getByText('logs-body')).toBeTruthy()
  })
})

describe('DeviceDetailPage — breadcrumb Integrations > Integration > Device', () => {
  beforeEach(() => {
    state.integrationId = 'int_0024'
    integrationState.answered = true
    localStorage.clear()
  })

  it('names the integration, then the device', () => {
    render(renderPage())
    const text = screen.getByRole('navigation').textContent ?? ''
    expect(text.indexOf('Integrations')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('Blocks')).toBeGreaterThan(text.indexOf('Integrations'))
    expect(text.indexOf('Porch light')).toBeGreaterThan(text.indexOf('Blocks'))
    expect(text).not.toContain('Devices')
  })
})

describe('DeviceDetailPage — the integration state stays visible (D315)', () => {
  beforeEach(() => {
    state.location = 'Kitchen'
    state.integrationId = 'int_0024'
    integrationState.answered = true
    localStorage.clear()
  })

  it('names a link no integration answers as missing', () => {
    state.integrationId = 'int_gone'
    render(renderPage())
    expect(screen.getByText('Missing integration')).toBeTruthy()
    expect(screen.queryByText('Loading integration…')).toBeNull()
  })

  it('reads an unanswered integrations query as loading, never as missing', () => {
    integrationState.answered = false
    render(renderPage())
    expect(screen.getByText('Loading integration…')).toBeTruthy()
    expect(screen.queryByText('Missing integration')).toBeNull()
  })

  it('shows neither when the integration resolves', () => {
    render(renderPage())
    expect(screen.queryByText('Missing integration')).toBeNull()
    expect(screen.queryByText('Loading integration…')).toBeNull()
  })
})
