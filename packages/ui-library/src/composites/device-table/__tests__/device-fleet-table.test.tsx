// @vitest-environment jsdom
/**
 * DeviceFleetTable: the registry-device list the admin uses (Devices, an
 * integration's devices, the nested list). Everything it offers is asserted
 * through the DOM the operator sees: the name is the link and a row click is
 * not navigation, accessories hang under their container and a search never
 * opens one, the integration filter matches the RESOLVED integration, the
 * Select batch mode, tags, and the responsive column classes.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChildLayout } from '@dominevo/types'
import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { DeviceQuickDetailProvider } from '../../../contexts/device-quick-detail'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import type { DeviceItemDevice } from '../../device-item/helpers'
import { DeviceFleetTable, type DeviceFleetTableProps } from '../device-fleet-table'
import { deviceIntegrationResolver } from '../device-integration'

// The delete confirm asks what the device is used by; here it answers "nothing".
// What the page's full listing answers for the ids on screen; `null` = unanswered.
const fullListing = vi.hoisted(() => ({
  rows: null as readonly Record<string, unknown>[] | null,
  asked: [] as unknown[],
  failed: false,
}))

vi.mock('../../../generated/system-hooks', () => ({
  useDeviceManagerListAll: (input: unknown, opts?: { enabled?: boolean }) => {
    if (opts?.enabled !== false) fullListing.asked.push(input)
    return {
      data: opts?.enabled === false ? undefined : (fullListing.rows ?? undefined),
      isError: fullListing.failed,
    }
  },
  useDeviceManagerGetDeviceUse: () => ({
    isLoading: false,
    data: { references: [], providers: [] },
  }),
  useAddonsList: () => ({ data: [] }),
  // The account list the owner badge reads (an admin read).
  useUserManagementListUsers: (_input: undefined, opts?: { enabled?: boolean }) => ({
    data: opts?.enabled === false ? undefined : [{ id: 'u-anna', username: 'anna' }],
  }),
}))

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: RO,
  })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

beforeEach(() => {
  window.history.replaceState(null, '', '/devices')
  localStorage.clear()
  fullListing.rows = null
  fullListing.asked = []
  fullListing.failed = false
})

const mockTrpc = {
  deviceManager: {
    getBindings: { query: async () => ({ deviceId: 0, entries: [] }) },
  },
} as unknown as UseDeviceProxyTrpc

const dev = (id: number, overrides: Partial<DeviceItemDevice> = {}): DeviceItemDevice => ({
  id,
  stableId: `s-${id}`,
  addonId: 'rtsp',
  type: 'camera',
  name: `Cam ${id}`,
  online: true,
  disabled: false,
  parentDeviceId: null,
  role: null,
  ...overrides,
})

function renderTable(
  props: Omit<DeviceFleetTableProps, 'trpc'>,
  openQuickDetail?: (deviceId: number) => void,
): ReturnType<typeof render> {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  const node: ReactNode = (
    <QueryClientProvider client={qc}>
      <ConfirmDialogProvider>
        {openQuickDetail !== undefined ? (
          <DeviceQuickDetailProvider open={openQuickDetail}>
            <DeviceFleetTable trpc={mockTrpc} {...props} />
          </DeviceQuickDetailProvider>
        ) : (
          <DeviceFleetTable trpc={mockTrpc} {...props} />
        )}
      </ConfirmDialogProvider>
    </QueryClientProvider>
  )
  return render(node)
}

const accessoryRows = (container: HTMLElement): number =>
  container.querySelectorAll('[data-testid="device-accessory-row"]').length

function search(term: string): void {
  fireEvent.change(screen.getByLabelText('Search devices by name, stableId or tag'), {
    target: { value: term },
  })
}

const INTEGRATIONS = [
  { id: 'int_rtsp', addonId: 'rtsp', name: 'Cantina' },
  { id: 'int_reolink', addonId: 'reolink', name: 'Casa' },
  { id: 'int_reolink_2', addonId: 'reolink', name: 'Homehub' },
  // D659: the "Blocks" integration creates composed devices; the addon that
  // SERVES them is `composer`, which is not this integration's addonId.
  { id: 'int_0024', addonId: 'core-blocks', name: 'Blocks' },
]
const integrationOf = deviceIntegrationResolver(INTEGRATIONS)
// One entry per integration ADDON, named generically — never one per instance.
const chips = [
  { id: 'rtsp', name: 'RTSP' },
  { id: 'reolink', name: 'Reolink' },
  { id: 'core-blocks', name: 'Blocks' },
]

describe('<DeviceFleetTable> rows', () => {
  it('says so when there are no devices', () => {
    renderTable({ devices: [] })
    expect(screen.getByText(/no devices yet/i)).toBeDefined()
  })

  it('the name is the link to the device page; a row click is not navigation', () => {
    const onNavigate = vi.fn()
    const { container } = renderTable({
      devices: [dev(1, { name: 'Cam One' })],
      onNavigate,
    })
    const link = screen.getByRole('link', { name: 'Cam One' })
    expect(link.getAttribute('href')).toBe('/devices/1')
    const row = container.querySelector('tbody tr')
    if (row) fireEvent.click(row)
    expect(onNavigate).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('names the owning account on the name line of a device that has one, and nothing on the others', () => {
    renderTable({
      devices: [
        dev(1, { name: 'iPhone', ownerUserId: 'u-anna' }),
        dev(2, { name: 'Cam Two' }),
        dev(3, { name: 'Tablet', ownerUserId: 'u-unknown' }),
      ],
    })
    const tags = screen.getAllByTestId('device-owner-tag')
    expect(tags).toHaveLength(1)
    expect(tags[0]?.textContent).toBe('anna')
    const row = tags[0]?.closest('tr')
    const nameLink = row === null || row === undefined ? null : within(row).getByRole('link')
    expect(nameLink?.textContent).toBe('iPhone')
    // On the NAME line, so an owned row is no taller than any other.
    expect(tags[0]?.parentElement?.parentElement).toBe(nameLink?.parentElement)
  })

  it('with a quick-detail provider a desktop row click opens it by id, and the name still navigates', () => {
    const onNavigate = vi.fn()
    const open = vi.fn()
    const { container } = renderTable(
      { devices: [dev(7, { name: 'Cam Seven' })], onNavigate },
      open,
    )
    const row = container.querySelector('tbody tr')
    if (row) fireEvent.click(row)
    expect(open).toHaveBeenCalledExactlyOnceWith(7)
    expect(onNavigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Cam Seven' }))
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(7)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('pages 120 devices at the default size of 50', () => {
    const devices = Array.from({ length: 120 }, (_, i) => dev(i + 1))
    const { container } = renderTable({ devices })
    expect(container.querySelectorAll('tbody tr').length).toBe(50)
    expect(screen.getByLabelText('Rows per page')).toBeDefined()
  })

  it('remembers the page size under the shared global key', () => {
    const devices = Array.from({ length: 120 }, (_, i) => dev(i + 1))
    renderTable({ devices })
    localStorage.setItem('dominevo.device-list.pageSize', '100')
    const second = renderTable({ devices })
    expect(second.container.querySelectorAll('tbody tr').length).toBeGreaterThan(50)
  })
})

describe('<DeviceFleetTable> integration', () => {
  it('filters by the RESOLVED integration, legacy rows through their addonId', () => {
    const devices = [
      dev(1, { addonId: 'rtsp', name: 'A' }),
      dev(2, { addonId: 'reolink', name: 'B' }),
      dev(3, { addonId: 'reolink', name: 'C' }),
    ]
    window.history.replaceState(null, '', '/devices?addon=reolink')
    renderTable({ devices, integrationOf, filters: { integrations: chips } })
    expect(screen.getByText('B')).toBeDefined()
    expect(screen.getByText('C')).toBeDefined()
    expect(screen.queryByText('A')).toBeNull()
  })

  it('a composer-served device created by "Blocks" is listed under the Blocks filter', () => {
    const devices = [
      dev(4603, {
        addonId: 'composer',
        integrationId: 'int_0024',
        name: 'Porch (composto)',
      }),
      dev(2, { addonId: 'reolink', name: 'B' }),
    ]
    window.history.replaceState(null, '', '/devices?addon=core-blocks')
    renderTable({ devices, integrationOf, filters: { integrations: chips } })
    expect(screen.getByText('Porch (composto)')).toBeDefined()
    expect(screen.queryByText('B')).toBeNull()
  })

  it('a list forced to one integration lists only its devices and has no integration menu', () => {
    const devices = [
      dev(4603, {
        addonId: 'composer',
        integrationId: 'int_0024',
        name: 'Porch (composto)',
      }),
      dev(2, { addonId: 'reolink', name: 'B' }),
    ]
    renderTable({ devices, integrationOf, forceIntegrationId: 'int_0024' })
    expect(screen.getByText('Porch (composto)')).toBeDefined()
    expect(screen.queryByText('B')).toBeNull()
    expect(screen.queryByRole('button', { name: /integration/i })).toBeNull()
  })

  it('an integration filter over NOT-YET-KNOWN integrations says so, never "no devices match"', () => {
    renderTable({
      devices: [dev(4603, { addonId: 'composer', integrationId: 'int_0024' })],
      integrationOf: deviceIntegrationResolver(undefined),
      forceIntegrationId: 'int_0024',
    })
    expect(screen.getByText('Loading integrations…')).toBeDefined()
    expect(screen.queryByText(/no devices match/i)).toBeNull()
  })

  it('a deep-linked integration chip over NOT-YET-KNOWN integrations lists nothing and says loading, never the whole fleet', () => {
    window.history.replaceState(null, '', '/devices?addon=reolink')
    renderTable({
      devices: [dev(1, { name: 'A' }), dev(2, { addonId: 'reolink', name: 'B' })],
      integrationOf: deviceIntegrationResolver(undefined),
      filters: { integrations: chips },
    })
    expect(screen.getByText('Loading integrations…')).toBeDefined()
    expect(screen.queryByText('A')).toBeNull()
    expect(screen.queryByText('B')).toBeNull()
  })

  it('the row badge is asked with the RESOLVED integration, not the serving addon', () => {
    const asked: string[] = []
    renderTable({
      devices: [dev(4603, { addonId: 'composer', integrationId: 'int_0024' })],
      context: 'devices',
      integrationOf,
      resolveIntegrationIcon: (_d, integration) => {
        asked.push(
          integration.kind === 'resolved' ? integration.integration.addonId : integration.kind,
        )
        return null
      },
    })
    expect(new Set(asked)).toEqual(new Set(['core-blocks']))
  })
})

describe('<DeviceFleetTable> accessories', () => {
  const KITCHEN = [
    dev(1, { name: 'Kitchen cam' }),
    dev(2, {
      name: 'Kitchen cam siren',
      role: 'siren',
      parentDeviceId: 1,
      groupParentId: 1,
      type: 'siren',
    }),
    dev(3, {
      name: 'Kitchen cam floodlight',
      role: 'floodlight',
      parentDeviceId: 1,
      groupParentId: 1,
      type: 'light',
    }),
  ]
  const HALL = dev(4, { name: 'Hall cam' })

  it('lists top-level rows only; accessories wait behind the chevron', () => {
    const { container } = renderTable({ devices: [...KITCHEN, HALL] })
    expect(container.querySelectorAll('tbody > tr').length).toBe(2)
    expect(accessoryRows(container)).toBe(0)
    fireEvent.click(screen.getByLabelText('Expand children'))
    expect(accessoryRows(container)).toBe(2)
  })

  it('a search narrows and never opens a parent', () => {
    const { container } = renderTable({ devices: [...KITCHEN, HALL] })
    search('kitchen')
    expect(container.querySelectorAll('tbody > tr').length).toBe(1)
    expect(accessoryRows(container)).toBe(0)
    expect(screen.getByLabelText('Expand children').getAttribute('aria-expanded')).toBe('false')
  })

  it('a parent the operator opened stays open across a search that hides it and back', () => {
    const { container } = renderTable({ devices: [...KITCHEN, HALL] })
    fireEvent.click(screen.getByLabelText('Expand children'))
    expect(accessoryRows(container)).toBe(2)
    search('hall')
    expect(screen.queryByText('Kitchen cam')).toBeNull()
    search('')
    expect(accessoryRows(container)).toBe(2)
    expect(screen.getByLabelText('Collapse children').getAttribute('aria-expanded')).toBe('true')
  })

  it('the type filter reads a container as its primary child, not as `container`', () => {
    const devices = [
      dev(1, { name: 'Robot', type: 'container', stableId: 'robot' }),
      dev(2, {
        name: 'Robot vacuum',
        type: 'vacuum',
        parentDeviceId: 1,
        groupParentId: 1,
        stableId: 'robot-vac',
      }),
      dev(3, { name: 'Lamp', type: 'light' }),
    ]
    window.history.replaceState(null, '', '/devices?type=vacuum')
    renderTable({ devices })
    expect(screen.getByText('Robot')).toBeDefined()
    expect(screen.queryByText('Lamp')).toBeNull()
  })

  it('an orphan accessory (parent absent) is a top-level row', () => {
    const { container } = renderTable({
      devices: [
        dev(2, { name: 'Loose siren', parentDeviceId: 99, groupParentId: 99, type: 'siren' }),
      ],
    })
    expect(container.querySelectorAll('tbody > tr').length).toBe(1)
    expect(screen.getByText('Loose siren')).toBeDefined()
  })
})

const PARENT_STABLE = 'container:abc'
const accessory = (id: number, suffix: string, name: string): DeviceItemDevice =>
  dev(id, {
    stableId: `${PARENT_STABLE}-${suffix}`,
    name,
    role: 'numeric-sensor',
    parentDeviceId: 1,
    groupParentId: 1,
    type: 'numeric-sensor',
  })

describe('<DeviceFleetTable> childLayout sections', () => {
  const expandFirst = (): void => {
    fireEvent.click(screen.getByLabelText('Expand children'))
  }

  it('without childLayout the accessories are flat, no section header', () => {
    renderTable({
      devices: [
        dev(1, { stableId: PARENT_STABLE, name: 'Container' }),
        accessory(2, 'voltage', 'Voltage'),
      ],
    })
    expandFirst()
    expect(screen.getByText('Voltage')).toBeDefined()
    expect(screen.queryByText('Diagnostics')).toBeNull()
  })

  it('listed children group into a collapsible section, open by default; unlisted stay flat', () => {
    const childLayout: ChildLayout = [
      { childKey: 'voltage', section: 'Diagnostics' },
      { childKey: 'current', section: 'Diagnostics' },
    ]
    renderTable({
      devices: [
        dev(1, { stableId: PARENT_STABLE, name: 'Container', childLayout }),
        accessory(2, 'voltage', 'Voltage'),
        accessory(3, 'current', 'Current'),
        accessory(4, 'plain', 'Plain'),
      ],
    })
    expandFirst()
    const header = screen.getByText('Diagnostics').closest('button')
    expect(header?.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Voltage')).toBeDefined()
    expect(screen.getByText('Plain')).toBeDefined()
    if (header) fireEvent.click(header)
    expect(header?.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Voltage')).toBeNull()
    expect(screen.getByText('Plain')).toBeDefined()
  })

  it('a disabled child sits in a trailing Disabled section, collapsed and muted', () => {
    const { container } = renderTable({
      devices: [
        dev(1, { stableId: PARENT_STABLE, name: 'Container' }),
        accessory(2, 'voltage', 'Voltage'),
        { ...accessory(3, 'off', 'Switched off'), disabled: true },
      ],
    })
    expandFirst()
    expect(screen.getByText('Voltage')).toBeDefined()
    expect(screen.queryByText('Switched off')).toBeNull()
    const disabled = screen.getByText('Disabled').closest('button')
    expect(disabled?.getAttribute('aria-expanded')).toBe('false')
    expect(disabled?.parentElement?.className).toContain('opacity-60')
    expect(container).toBeTruthy()
  })

  it('strips the parent prefix a provider baked into a child name', () => {
    renderTable({
      devices: [
        dev(1, { stableId: PARENT_STABLE, name: 'Ecowitt Gateway' }),
        accessory(2, 'weather', 'Ecowitt Gateway — weather-station'),
      ],
    })
    expandFirst()
    expect(screen.getByText('weather-station')).toBeDefined()
    expect(screen.queryByText('Ecowitt Gateway — weather-station')).toBeNull()
  })
})

describe('<DeviceFleetTable> columns', () => {
  const headers = (container: HTMLElement): (string | undefined)[] =>
    [...container.querySelectorAll('thead th')]
      .map((th) => th.textContent?.trim())
      .filter((label) => label !== 'Actions')

  it('the devices context shows Name, Type, Instance, Hardware, Last seen and Preview — no Features', () => {
    const { container } = renderTable({ devices: [dev(1)] })
    expect(headers(container)).toEqual([
      'Name',
      'Type',
      'Instance',
      'Hardware',
      'Last seen',
      'Preview',
    ])
  })

  it('the integration-detail context has no Type column and no integration badge', () => {
    const { container } = renderTable({
      devices: [dev(1)],
      context: 'integration-detail',
      integrationOf,
      resolveIntegrationIcon: () => <span data-testid="integ-icon">HA</span>,
    })
    expect(headers(container)).toEqual(['Name', 'Hardware', 'Last seen', 'Preview'])
    expect(screen.queryByTestId('integ-icon')).toBeNull()
  })

  it('the devices context draws the integration badge beside the name', () => {
    renderTable({
      devices: [dev(1)],
      context: 'devices',
      integrationOf,
      resolveIntegrationIcon: () => <span data-testid="integ-icon">HA</span>,
    })
    expect(screen.getByTestId('integ-icon')).toBeDefined()
  })

  it('Type, Instance and Hardware fold away by breakpoint, header and cell together', () => {
    const { container } = renderTable({ devices: [dev(1)] })
    const th = (label: string): HTMLElement | undefined =>
      [...container.querySelectorAll<HTMLElement>('thead th')].find(
        (el) => el.textContent?.trim() === label,
      )
    expect(th('Type')?.className).toContain('hidden lg:table-cell')
    expect(th('Instance')?.className).toContain('hidden xl:table-cell')
    expect(th('Hardware')?.className).toContain('hidden xl:table-cell')
    expect(th('Last seen')?.className).toContain('hidden lg:table-cell')
    const cells = [...container.querySelectorAll<HTMLElement>('tbody tr:first-child td')]
    expect(cells.filter((c) => c.className.includes('hidden lg:table-cell')).length).toBe(2)
    expect(cells.filter((c) => c.className.includes('hidden xl:table-cell')).length).toBe(2)
    expect(th('Name')?.className).not.toContain('hidden')
    expect(th('Preview')?.className).not.toContain('hidden')
  })

  it('the Last seen column sorts known stamps and keeps unknown ones last in both directions', () => {
    const stamp = Date.UTC(2026, 11, 8, 12, 0, 0)
    const { container } = renderTable({
      devices: [
        { ...dev(1), name: 'Unknown' },
        { ...dev(2), name: 'Older', lastSeenAt: stamp - 3_600_000 },
        { ...dev(3), name: 'Newer', lastSeenAt: stamp },
      ],
    })
    const header = [...container.querySelectorAll<HTMLElement>('thead th')].find(
      (el) => el.textContent?.trim() === 'Last seen',
    )
    const click = (): void => {
      const target = header?.querySelector('button') ?? header
      if (target === undefined || target === null) throw new Error('no Last seen header')
      fireEvent.click(target)
    }
    const names = (): string[] =>
      [...container.querySelectorAll<HTMLElement>('tbody tr')].map(
        (r) => /Unknown|Older|Newer/.exec(r.textContent ?? '')?.[0] ?? '',
      )
    click()
    expect(names()).toEqual(['Older', 'Newer', 'Unknown'])
    click()
    expect(names()).toEqual(['Newer', 'Older', 'Unknown'])
  })

  it('the controls column is the last one', () => {
    const { container } = renderTable({ devices: [dev(1)] })
    const all = headers(container)
    expect(all[all.length - 1]).toBe('Preview')
  })
})

describe('<DeviceFleetTable> instance column, hardware and type', () => {
  const column = (container: HTMLElement, header: string): string[] => {
    const index = [...container.querySelectorAll('thead th')].findIndex(
      (th) => th.textContent?.trim() === header,
    )
    return [...container.querySelectorAll('tbody tr')].map((tr) => {
      const cell = tr.querySelectorAll('td')[index]
      // The Hardware cell also holds its (hidden) tooltip dump: read the visible line.
      return (cell?.querySelector('.truncate') ?? cell)?.textContent?.trim() ?? ''
    })
  }

  it('the Instance column names the integration INSTANCE of each row, not its addon', () => {
    const { container } = renderTable({
      devices: [
        dev(1, { addonId: 'reolink', integrationId: 'int_reolink', name: 'A' }),
        dev(2, { addonId: 'reolink', integrationId: 'int_reolink_2', name: 'B' }),
        dev(3, { addonId: 'rtsp', name: 'C' }),
      ],
      integrationOf,
      filters: { integrations: chips },
    })
    expect(column(container, 'Instance')).toEqual(['Casa', 'Homehub', 'Cantina'])
  })

  it('the Instance column shows a Skeleton while integrations are unanswered, and no integration for an orphan', () => {
    const pending = renderTable({
      devices: [dev(1, { integrationId: 'int_reolink' })],
      integrationOf: deviceIntegrationResolver(undefined),
    })
    expect(column(pending.container, 'Instance')).toEqual([''])
    expect(pending.container.querySelector('[data-testid="instance-pending"]')).not.toBeNull()
    pending.unmount()
    const { container } = renderTable({
      devices: [dev(1, { integrationId: 'int_gone' })],
      integrationOf,
    })
    expect(column(container, 'Instance')).toEqual(['No integration'])
  })

  it('the integration filter lists ONE entry per addon and matches every device of that addon', () => {
    const devices = [
      dev(1, { addonId: 'reolink', integrationId: 'int_reolink', name: 'A' }),
      dev(2, { addonId: 'reolink', integrationId: 'int_reolink_2', name: 'B' }),
      dev(3, { addonId: 'rtsp', integrationId: 'int_rtsp', name: 'C' }),
    ]
    renderTable({ devices, integrationOf, filters: { integrations: chips } })
    fireEvent.click(screen.getByRole('button', { name: /^Integration/ }))
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Reolink (2)', 'RTSP (1)'])
  })

  it('choosing the addon entry keeps both of its instances', () => {
    const devices = [
      dev(1, { addonId: 'reolink', integrationId: 'int_reolink', name: 'A' }),
      dev(2, { addonId: 'reolink', integrationId: 'int_reolink_2', name: 'B' }),
      dev(3, { addonId: 'rtsp', integrationId: 'int_rtsp', name: 'C' }),
    ]
    window.history.replaceState(null, '', '/devices?addon=reolink')
    renderTable({ devices, integrationOf, filters: { integrations: chips } })
    expect(screen.getByText('A')).toBeDefined()
    expect(screen.getByText('B')).toBeDefined()
    expect(screen.queryByText('C')).toBeNull()
  })

  it('Hardware is filled from the full listing of the ids on screen, for rows whose slim metadata is null', () => {
    fullListing.rows = [
      { id: 1, metadata: { manufacturer: 'Reolink', model: 'RLC-811A' } },
      { id: 2, metadata: { manufacturer: 'Hikvision', model: 'DS-2CD2186G2-ISU' } },
    ]
    const { container } = renderTable({
      devices: [dev(1, { metadata: null }), dev(2, { metadata: null }), dev(3, { metadata: null })],
    })
    expect(column(container, 'Hardware')).toEqual([
      'Reolink · RLC-811A',
      'Hikvision · DS-2CD2186G2-ISU',
      '—',
    ])
    expect(fullListing.asked).toContainEqual({ deviceIds: [1, 2, 3], projection: 'full' })
  })

  it('an unanswered or failed hardware query is an empty cell, never the em-dash; only an answer with nothing says "—"', () => {
    const devices = [dev(1, { metadata: null })]
    // pending: the query has not answered
    const pending = renderTable({ devices })
    expect(column(pending.container, 'Hardware')).toEqual([''])
    expect(pending.container.querySelector('[data-testid="hardware-pending"]')).not.toBeNull()
    pending.unmount()
    // failed
    fullListing.failed = true
    const failed = renderTable({ devices })
    expect(column(failed.container, 'Hardware')).toEqual([''])
    // a failed ask has nothing to wait for: no Skeleton either
    expect(failed.container.querySelector('[data-testid="hardware-pending"]')).toBeNull()
    failed.unmount()
    // answered, nothing for this row: the em-dash
    fullListing.failed = false
    fullListing.rows = []
    const answered = renderTable({ devices })
    expect(column(answered.container, 'Hardware')).toEqual(['—'])
  })

  it('asks nothing when every row already carries its metadata', () => {
    const { container } = renderTable({
      devices: [dev(1, { metadata: { manufacturer: 'Acme', model: 'X1' } })],
    })
    expect(column(container, 'Hardware')).toEqual(['Acme · X1'])
    expect(fullListing.asked).toEqual([])
  })

  it('the Type column shows the TRANSLATED type name with its icon, and the name cell keeps one only below lg', () => {
    const { container } = renderTable({
      devices: [dev(1, { type: 'camera' }), dev(2, { type: 'water-heater' })],
    })
    expect(column(container, 'Type')).toEqual(['Camera', 'Water heater'])
    const typeCell = container.querySelector('tbody tr td:nth-child(2)')
    expect(typeCell?.querySelector('svg')).not.toBeNull()
    const nameCell = container.querySelector('tbody tr td:nth-child(1)')
    const lead = nameCell?.querySelector('svg')?.closest('span.lg\\:hidden')
    expect(lead).not.toBeNull()
  })

  it('the Type and Role filter options carry the catalogue icon', () => {
    renderTable({
      devices: [
        dev(1, { type: 'camera', role: 'floodlight' }),
        dev(2, { type: 'siren', role: 'alarm-siren' }),
      ],
    })
    fireEvent.click(
      screen
        .getAllByRole('button', { name: /^Type/ })
        .filter((b) => b.closest('thead') === null)[0] as HTMLElement,
    )
    for (const option of screen.getAllByRole('option')) {
      expect(option.querySelector('svg')).not.toBeNull()
    }
  })
})

describe('<DeviceFleetTable> batch mode', () => {
  const actions = () => ({
    remove: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
  })
  const two = [dev(1, { name: 'Cam One' }), dev(2, { name: 'Cam Two' })]

  it('is OFF by default: no checkboxes, no bulk bar', () => {
    renderTable({ devices: two, batchActions: actions() })
    expect(screen.queryAllByRole('checkbox').length).toBe(0)
    expect(screen.queryByRole('button', { name: /disable/i })).toBeNull()
  })

  it('Select turns it on, revealing checkboxes and the bulk actions once something is selected', () => {
    renderTable({ devices: two, batchActions: actions() })
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    const boxes = screen
      .getAllByRole('checkbox')
      .filter((b) => b.getAttribute('aria-label')?.startsWith('Select Cam'))
    expect(boxes.length).toBe(2)
    fireEvent.click(boxes[0]!)
    expect(screen.getByRole('button', { name: /disable/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /enable/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /delete/i })).toBeDefined()
  })

  it('wires the bulk actions to the callbacks, with numeric device ids', () => {
    const a = actions()
    renderTable({ devices: two, batchActions: a })
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    fireEvent.click(screen.getByLabelText('Select Cam One'))
    fireEvent.click(screen.getByRole('button', { name: /disable/i }))
    expect(a.disable).toHaveBeenCalledWith({ deviceId: 1 })
  })

  it('Done leaves batch mode and clears the selection', () => {
    renderTable({ devices: two, batchActions: actions() })
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    fireEvent.click(screen.getByLabelText('Select Cam One'))
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }))
    expect(screen.queryByLabelText('Select Cam One')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    expect((screen.getByLabelText('Select Cam One') as HTMLInputElement).checked).toBe(false)
  })

  it('in batch mode a row click selects and does not navigate', () => {
    const onNavigate = vi.fn()
    renderTable({ devices: two, batchActions: actions(), onNavigate })
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    const row = screen.getByText('Cam One').closest('tr')
    if (row) fireEvent.click(row)
    expect((screen.getByLabelText('Select Cam One') as HTMLInputElement).checked).toBe(true)
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('selecting never offers a checkbox on an accessory row', () => {
    const devices = [
      dev(1, { name: 'Cam' }),
      dev(2, {
        name: 'Floodlight',
        role: 'floodlight',
        parentDeviceId: 1,
        groupParentId: 1,
        type: 'light',
      }),
    ]
    renderTable({ devices, batchActions: actions() })
    fireEvent.click(screen.getByRole('button', { name: /^select$/i }))
    fireEvent.click(screen.getByLabelText('Expand children'))
    expect(screen.getAllByLabelText(/^Select (Cam|Floodlight)/).length).toBe(1)
  })
})

describe('<DeviceFleetTable> delete', () => {
  it('a delete handler puts a trash on the row; the confirm runs it once', async () => {
    const onDeleteDevice = vi.fn(() => Promise.resolve())
    renderTable({ devices: [dev(1, { name: 'Cam One' })], onDeleteDevice })
    fireEvent.click(screen.getByLabelText('Delete device'))
    expect(onDeleteDevice).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await vi.waitFor(() => expect(onDeleteDevice).toHaveBeenCalledTimes(1))
  })

  it('without a handler no trash renders', () => {
    renderTable({ devices: [dev(1)] })
    expect(screen.queryByLabelText('Delete device')).toBeNull()
  })

  it('a removal in flight dims the row', () => {
    const { container } = renderTable({
      devices: [dev(1, { name: 'Cam One' })],
      rowOperation: () => ({ kind: 'pending' }),
    })
    expect(container.querySelector('tbody tr')?.getAttribute('aria-busy')).toBe('true')
  })
})

describe('<DeviceFleetTable> tags', () => {
  const TAGGED = [
    dev(1, { name: 'Porch cam', tags: ['Garden', 'Night'] }),
    dev(2, { name: 'Shed cam', tags: ['Garden'] }),
    dev(3, { name: 'Hall cam' }),
  ]

  it('the search matches a tag name, and a row shows its tags', () => {
    renderTable({ devices: TAGGED })
    search('night')
    expect(screen.getByText('Porch cam')).toBeTruthy()
    expect(screen.queryByText('Shed cam')).toBeNull()
    expect(screen.getAllByText('Night').length).toBeGreaterThan(0)
  })

  it('by tag: a device with two tags is under both, untagged last', () => {
    renderTable({ devices: TAGGED })
    fireEvent.click(screen.getByRole('radio', { name: 'By tag' }))
    const groups = within(screen.getByTestId('tag-groups-devices')).getAllByRole('region')
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Garden', 'Night', 'No tag'])
    expect(within(groups[0] as HTMLElement).getByText('Porch cam')).toBeTruthy()
    expect(within(groups[1] as HTMLElement).getByText('Porch cam')).toBeTruthy()
    expect(within(groups[2] as HTMLElement).getByText('Hall cam')).toBeTruthy()
  })

  it('reads the primary child as primary of its container, and a hub camera as adopted by', () => {
    renderTable({
      devices: [
        dev(5766, { name: 'Battery', parentDeviceId: 5684, groupParentId: 5684 }),
        dev(12, { name: 'Porch', parentDeviceId: 3, groupParentId: 3 }),
      ],
      resolveParent: (id) =>
        id === 5684
          ? {
              id: 5684,
              name: 'Enpal system',
              type: 'container',
              primaryChildId: 5766,
            }
          : { id: 3, name: 'Home hub', type: 'gateway' },
    })
    expect(screen.getByText('Primary · Enpal system')).toBeTruthy()
    expect(screen.getByText('Adopted by Home hub')).toBeTruthy()
  })
})
