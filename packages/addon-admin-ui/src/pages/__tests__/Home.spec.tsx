/// <reference types="@testing-library/jest-dom" />

/**
 * Home — the system-health page. Each section reads one existing query and
 * tells three states apart (D315 / D393): not answered yet is a skeleton,
 * failed is "unavailable", answered-with-nothing is the empty line. A number
 * is never drawn from a query that has not answered.
 */
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

interface QueryStub<T> {
  readonly data: T | undefined
  readonly isLoading: boolean
  readonly isError: boolean
}

const { state, ready, pending, failed } = vi.hoisted(() => {
  const readyQuery = <T,>(data: T): QueryStub<T> => ({ data, isLoading: false, isError: false })
  const pendingQuery = <T,>(): QueryStub<T> => ({
    data: undefined,
    isLoading: true,
    isError: false,
  })
  const failedQuery = <T,>(): QueryStub<T> => ({ data: undefined, isLoading: false, isError: true })
  return {
    ready: readyQuery,
    pending: pendingQuery,
    failed: failedQuery,
    state: {} as Record<string, QueryStub<unknown>>,
  }
})

function topologyNode(
  id: string,
  name: string,
  isHub: boolean,
  isOnline: boolean,
  version: string,
) {
  return {
    id,
    name,
    isHub,
    isOnline,
    localIps: [],
    addons: [],
    rootPackage: isOnline ? { name: '@dominevo/server', version } : null,
  }
}

const NODES = [
  topologyNode('hub', 'Hub', true, true, '1.2.0'),
  topologyNode('agent-a', 'Garage agent', false, true, '1.1.0'),
  topologyNode('agent-b', 'Attic agent', false, false, '1.2.0'),
]
const DEVICES = [
  { id: 1, name: 'Porch', isCamera: true, online: true, disabled: false },
  { id: 2, name: 'Driveway', isCamera: true, online: false, disabled: false },
  { id: 3, name: 'Spare', isCamera: true, online: false, disabled: true },
  { id: 4, name: 'Lamp', isCamera: false, online: true, disabled: false },
]
const INTEGRATIONS = [
  { id: 'i1', addonId: 'matter', name: 'Matter broker', enabled: true, processState: 'running' },
  { id: 'i2', addonId: 'zigbee', name: 'Zigbee', enabled: true, processState: 'crashed' },
  { id: 'i3', addonId: 'mqtt', name: 'MQTT', enabled: false, processState: 'stopped' },
]
const ALERTS = [
  {
    id: 'a1',
    title: 'Disk almost full',
    message: 'Retention starts pruning soon.',
    severity: 'warning',
    read: false,
    action: { href: '/system/storage', label: 'Open' },
  },
  { id: 'a2', title: 'Old news', message: 'Gone.', severity: 'info', read: true },
]
const UPDATES = [{ name: '@dominevo/addon-ai', latestVersion: '2.0.0' }]
const LOCATIONS = [
  {
    id: 'l1',
    type: 'recordings',
    displayName: 'Main disk',
    config: {},
    enabled: true,
    mode: 'active',
    capacity: { totalBytes: 1000, availableBytes: 250 },
  },
  {
    id: 'l2',
    type: 'recordings',
    displayName: 'USB disk',
    config: {},
    enabled: true,
    mode: 'active',
    capacity: null,
  },
]
const JOBS = [
  { jobId: 'j1', kind: 'backup', titleKey: 'x.missing', titleParams: {}, state: 'running' },
]

function resetState(): void {
  state['topology'] = ready(NODES)
  state['devices'] = ready(DEVICES)
  state['integrations'] = ready(INTEGRATIONS)
  state['alerts'] = ready(ALERTS)
  state['updates'] = ready(UPDATES)
  state['locations'] = ready(LOCATIONS)
  state['jobs'] = ready(JOBS)
}

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    // The real hook names its answer `nodes`, not `data`.
    useClusterTopology: () => ({
      nodes: state['topology']?.data,
      isLoading: state['topology']?.isLoading ?? false,
      isError: state['topology']?.isError ?? false,
    }),
    useDeviceManagerListAll: () => state['devices'],
    useIntegrationsList: () => state['integrations'],
    useAlertsList: () => state['alerts'],
    useAddonsListUpdates: () => state['updates'],
    useStorageListLocations: () => state['locations'],
    useJobsList: () => state['jobs'],
  }
})

vi.mock('../../components/pipeline/CameraAssignmentsTable', () => ({
  CameraAssignmentsTable: ({ variant }: { variant?: string }) => (
    <div data-testid="camera-table-stub" data-variant={variant} />
  ),
}))

import { HOME_ROUTES } from '../home-routes'

function renderHome(path = '/home'): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route>{HOME_ROUTES}</Route>
          <Route path="*" element={<div data-testid="elsewhere">elsewhere</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function section(id: string): Promise<HTMLElement> {
  return await screen.findByTestId(`home-section-${id}`)
}

describe('Home sections from answered queries', () => {
  beforeEach(resetState)

  it('nodes: online of total, the offline one named, a version mismatch flagged, linked', async () => {
    renderHome()
    const nodes = await section('nodes')
    expect(within(nodes).getByTestId('home-nodes-count')).toHaveTextContent('2 of 3 online')
    expect(within(nodes).getByText('Attic agent')).toBeInTheDocument()
    expect(within(nodes).getByText(/version differs/i)).toBeInTheDocument()
    expect(within(nodes).getByRole('link', { name: /nodes/i })).toHaveAttribute(
      'href',
      '/system/nodes',
    )
  })

  it('cameras: switched-off cameras are shown apart, never counted as offline', async () => {
    renderHome()
    const cameras = await section('cameras')
    expect(within(cameras).getByTestId('home-cameras-count')).toHaveTextContent('1 of 2 online')
    expect(within(cameras).getByText('Driveway')).toBeInTheDocument()
    expect(within(cameras).getByTestId('home-cameras-off')).toHaveTextContent('1 switched off')
    expect(within(cameras).getByRole('link', { name: /cameras/i })).toHaveAttribute(
      'href',
      '/devices',
    )
  })

  it('integrations: errors first, each row links to its integration', async () => {
    renderHome()
    const integrations = await section('integrations')
    const rows = within(integrations).getAllByTestId('home-integration-row')
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Zigbee'),
      expect.stringContaining('Matter broker'),
      expect.stringContaining('MQTT'),
    ])
    expect(within(rows[0]!).getByRole('link')).toHaveAttribute('href', '/integrations/zigbee')
  })

  it('alerts: only the open ones, linked to their action', async () => {
    renderHome()
    const alerts = await section('alerts')
    expect(within(alerts).getByText('Disk almost full')).toBeInTheDocument()
    expect(within(alerts).queryByText('Old news')).not.toBeInTheDocument()
  })

  it('alerts: the message sits under the title, clamped to two lines', async () => {
    renderHome()
    const message = within(await section('alerts')).getByTestId('home-alert-message')
    expect(message).toHaveTextContent('Retention starts pruning soon.')
    expect(message.className).toContain('line-clamp-2')
  })

  it('updates, storage and jobs show their numbers and link to the owning page', async () => {
    renderHome()
    expect(
      await within(await section('updates')).findByTestId('home-updates-count'),
    ).toHaveTextContent('1')
    const storage = await section('storage')
    expect(within(storage).getByText('Main disk')).toBeInTheDocument()
    expect(within(storage).getByText('75%')).toBeInTheDocument()
    const jobs = await section('jobs')
    expect(within(jobs).getByTestId('home-jobs-count')).toHaveTextContent('1')
    expect(within(jobs).getByRole('link', { name: /jobs/i })).toHaveAttribute(
      'href',
      '/system/diagnostics?tab=jobs',
    )
  })

  it('storage: a location whose capacity is unknown reads unknown, never 0%', async () => {
    renderHome()
    const storage = await section('storage')
    const usb = within(storage).getByText('USB disk').closest('li')
    expect(usb).not.toBeNull()
    expect(within(usb as HTMLElement).getByText(/unknown/i)).toBeInTheDocument()
    expect(within(usb as HTMLElement).queryByText('0%')).not.toBeInTheDocument()
  })
})

describe('Home nodes: one card per node', () => {
  beforeEach(resetState)

  it('a single node is expanded', async () => {
    state['topology'] = ready([topologyNode('hub', 'Hub', true, true, '1.2.0')])
    renderHome()
    expect(await screen.findByTestId('home-node-hub-body')).toBeInTheDocument()
  })

  it('hub plus agents: only the hub is expanded, an agent opens on click', async () => {
    renderHome()
    await section('nodes')
    expect(screen.getByTestId('home-node-hub-body')).toBeInTheDocument()
    expect(screen.queryByTestId('home-node-agent-a-body')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('home-node-cards')).getByText('Garage agent'))
    expect(await screen.findByTestId('home-node-agent-a-body')).toBeInTheDocument()
  })

  it('a missing measurement reads a dash, never 0%', async () => {
    renderHome()
    await section('nodes')
    const cpu = screen.getByTestId('home-node-hub-cpu')
    expect(within(cpu).getByTestId('home-node-hub-cpu-total')).toHaveTextContent('—')
    expect(within(cpu).queryByText('0%')).not.toBeInTheDocument()
  })

  it('an offline node is drawn offline, with no bars', async () => {
    renderHome()
    await section('nodes')
    fireEvent.click(within(screen.getByTestId('home-node-cards')).getByText('Attic agent'))
    expect(await screen.findByTestId('home-node-agent-b-offline')).toBeInTheDocument()
    expect(screen.queryByTestId('home-node-agent-b-cpu')).not.toBeInTheDocument()
  })
})

describe('Home cameras and pipeline', () => {
  beforeEach(resetState)

  it('is a full-width section hosting the shared overview table', async () => {
    renderHome()
    const section_ = await section('camera-pipeline')
    expect(within(section_).getByTestId('camera-table-stub')).toHaveAttribute(
      'data-variant',
      'overview',
    )
  })
})

describe('Home: pending, failed and empty are three different things', () => {
  beforeEach(resetState)

  it('a query that has not answered shows a skeleton and no number', async () => {
    state['topology'] = pending()
    renderHome()
    const nodes = await section('nodes')
    expect(within(nodes).getByTestId('home-skeleton')).toBeInTheDocument()
    expect(within(nodes).queryByTestId('home-nodes-count')).not.toBeInTheDocument()
    expect(within(nodes).queryByText(/unavailable/i)).not.toBeInTheDocument()
    // The other sections are unaffected.
    expect(within(await section('cameras')).getByTestId('home-cameras-count')).toBeInTheDocument()
  })

  it('a query that failed says unavailable, never 0 or empty', async () => {
    state['jobs'] = failed()
    state['alerts'] = failed()
    renderHome()
    const jobs = await section('jobs')
    expect(within(jobs).getByText(/unavailable/i)).toBeInTheDocument()
    expect(within(jobs).queryByTestId('home-jobs-count')).not.toBeInTheDocument()
    const alerts = await section('alerts')
    expect(within(alerts).getByText(/unavailable/i)).toBeInTheDocument()
    expect(within(alerts).queryByText(/no open alerts/i)).not.toBeInTheDocument()
  })

  it('a query that answered with nothing says so', async () => {
    state['alerts'] = ready([])
    state['jobs'] = ready([])
    renderHome()
    expect(within(await section('alerts')).getByText(/no open alerts/i)).toBeInTheDocument()
    expect(within(await section('jobs')).getByTestId('home-jobs-count')).toHaveTextContent('0')
  })
})

describe('Home is the index', () => {
  beforeEach(() => {
    resetState()
    window.localStorage.setItem('dominevo:last-path', '/system/storage')
  })

  it('/ renders Home even with a saved last location', async () => {
    renderHome('/')
    expect(await section('nodes')).toBeInTheDocument()
    expect(screen.queryByTestId('elsewhere')).not.toBeInTheDocument()
  })

  it('/home renders Home', async () => {
    renderHome('/home')
    expect(await section('nodes')).toBeInTheDocument()
  })
})
