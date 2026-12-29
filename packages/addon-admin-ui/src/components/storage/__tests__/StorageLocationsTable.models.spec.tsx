/**
 * The AI models rows of the Storage table (one per node, D1322): kept together, nothing to switch or
 * delete, unknown figures said as unknown, and the limit saved from the dialog refreshes the row.
 * Only the hub is stubbed; the table, the cells and the dialog are the real ones.
 */
import type { NodeDirectory, StorageLocation } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  locations: [] as unknown[],
  directory: undefined as unknown,
  update: vi.fn(async (_input: unknown) => ({ ok: true as const })),
  remove: vi.fn(async (_input: unknown) => ({ ok: true as const })),
}))

const OWNER = 'storage-orchestrator'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const answered = (data: unknown) => ({
    data,
    error: null,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  })
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  return {
    ...actual,
    useEventInvalidation: () => ({ pending: false, refreshNow: vi.fn() }),
    useAddonsListCapabilityProviders: () => answered([{ addonId: OWNER, isActive: true }]),
    useAddonsList: () => answered([{ manifest: { id: OWNER, name: 'Storage' } }]),
    useInstancesOfCap: () => ({ data: [], isLoading: false }),
    useAddonsSetCapabilityProviderEnabled: idle,
    useAddonsRestartAddon: idle,
    useAddonsCustom: idle,
    useIntegrationInstancesUpdateInstance: idle,
    useIntegrationInstancesSetInstanceEnabled: idle,
    LogStream: () => null,
    EventStream: () => null,
    useStorageListLocations: () => answered(h.locations),
    useStorageListLocationDeclarations: () =>
      answered([
        { id: 'recordings', displayName: 'Recordings', cardinality: 'multi' },
        { id: 'models', displayName: 'AI models', cardinality: 'single', perNode: true },
      ]),
    useStorageListDrainProgress: () => answered([]),
    useRecordingArchiveGetStorageUsage: () => answered(undefined),
    useNodesDirectory: () => answered(h.directory),
    useSystem: () => ({
      trpcClient: {
        integrationInstances: {
          describe: {
            query: async () => ({
              role: 'services',
              instanceMode: 'multiple',
              kind: 'storage-location',
              canTest: true,
              mintsId: true,
              kinds: [
                { id: 'recordings', label: 'Recordings', functionCap: 'storage' },
                {
                  id: 'models',
                  label: 'AI models',
                  functionCap: 'storage',
                  canTest: false,
                  creatable: false,
                },
              ],
            }),
          },
          listInstances: {
            query: async () =>
              h.locations.map((one) => {
                const l = one as StorageLocation
                return {
                  id: l.id,
                  name: l.displayName,
                  kind: l.type,
                  configured: true,
                  enabled: true,
                  formValues: { ...l.config },
                  status: { state: 'ok', label: 'active' },
                }
              }),
          },
          instanceFormSchema: {
            query: async () => ({
              sections: [
                {
                  id: 'keep-free',
                  title: 'Free space',
                  columns: 1,
                  fields: [{ type: 'number', key: 'minFreeGb', label: 'Keep free (GB)', min: 0 }],
                },
              ],
            }),
          },
          updateInstance: { mutate: h.update },
          deleteInstance: { mutate: h.remove },
        },
      },
    }),
  }
})

import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { StorageLocationsTable } from '../StorageLocationsTable'

const GB = 1024 ** 3

const location = (
  id: string,
  type: string,
  displayName: string,
  free: number | null,
): StorageLocation => ({
  id,
  type,
  displayName,
  namedBySystem: true,
  providerId: 'filesystem-storage',
  config: { basePath: `/data/${type}`, minFreeGb: 20 },
  nodeId: id.endsWith(':default') ? 'hub' : id.slice(id.indexOf(':') + 1),
  isSystem: false,
  enabled: true,
  mode: 'active',
  capacity: free === null ? null : { totalBytes: 100 * GB, availableBytes: free * GB },
  createdAt: 1,
  updatedAt: 1,
})

const DIRECTORY: NodeDirectory = {
  complete: true,
  nodes: [
    { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
    { id: 'garage', name: 'Garage', isHub: false, isOnline: true },
    { id: 'attic', name: 'Attic', isHub: false, isOnline: false },
  ],
}

function renderTable() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <StorageLocationsTable />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return invalidate
}

async function rowOf(name: string): Promise<HTMLElement> {
  const row = (await screen.findByText(name)).closest('tr')
  if (row === null) throw new Error(`no row for ${name}`)
  return row
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  h.update.mockClear()
  h.directory = DIRECTORY
  h.locations = [
    location('models:default', 'models', 'AI models (Hub)', 60),
    location('recordings:default', 'recordings', 'Main disk', 60),
    location('models:garage', 'models', 'AI models (Garage)', 11),
    location('models:attic', 'models', 'AI models (Attic)', null),
  ]
})

describe('the AI models rows of the Storage table', () => {
  it('stand together after the other locations, each with its folder', async () => {
    renderTable()
    const hub = await rowOf('AI models (Hub)')
    const names = [...document.querySelectorAll('[data-cell="name"] .font-medium')]
    expect(names.map((n) => n.textContent)).toEqual([
      'Main disk',
      'AI models (Hub)',
      'AI models (Garage)',
      'AI models (Attic)',
    ])
    expect(within(hub).getByText('/data/models')).toBeTruthy()
  })

  it('offer Edit and nothing else: no switch, no test, no delete, no state', async () => {
    renderTable()
    const hub = await rowOf('AI models (Hub)')
    expect(within(hub).queryByRole('switch')).toBeNull()
    expect(within(hub).queryByRole('button', { name: /^(Test|Delete)/ })).toBeNull()
    expect(within(hub).queryByText('Active')).toBeNull()
    expect(within(hub).getByRole('button', { name: /^Edit/ })).toBeTruthy()
    // An ordinary location keeps its own controls.
    expect(within(await rowOf('Main disk')).getByRole('switch')).toBeTruthy()
  })

  it('below the limit the row says what stops and what to do; the others do not', async () => {
    renderTable()
    const garage = await rowOf('AI models (Garage)')
    expect(within(garage).getByText('Low space')).toBeTruthy()
    expect(
      within(garage).getAllByText(/New models are not downloaded: 11\.0 GB free, 20\.0 GB to keep/),
    ).not.toHaveLength(0)
    const hub = await rowOf('AI models (Hub)')
    expect(within(hub).getByText('Ready')).toBeTruthy()
    expect(within(hub).queryByText(/not downloaded/)).toBeNull()
  })

  it('an offline node says so, and its disk is unknown rather than empty', async () => {
    renderTable()
    const attic = await rowOf('AI models (Attic)')
    expect(within(attic).getByText('Node offline')).toBeTruthy()
    expect(within(attic).getAllByText(/^Capacity unknown/)).not.toHaveLength(0)
    expect(within(attic).queryByText(/\b0 B\b/)).toBeNull()
  })

  it('the row of a removed node says so and can go, and the question is true for it', async () => {
    h.locations = [
      location('models:default', 'models', 'AI models (Hub)', 60),
      {
        ...location('models:shed', 'models', 'AI models (Shed)', null),
        mode: 'disabled',
        enabled: false,
      },
    ]
    renderTable()
    const shed = await rowOf('AI models (Shed)')
    expect(within(shed).getByText('Node removed')).toBeTruthy()
    fireEvent.click(within(shed).getByRole('button', { name: /^Delete/ }))
    const ask = await screen.findByRole('dialog')
    expect(within(ask).getByText(/no file is deleted/)).toBeTruthy()
    expect(within(ask).queryByText(/credentials/)).toBeNull()
    fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(h.remove).toHaveBeenCalledWith({ addonId: OWNER, id: 'models:shed' }),
    )
  })

  it('without a node list nobody is called offline', async () => {
    h.directory = undefined
    renderTable()
    const attic = await rowOf('AI models (Attic)')
    expect(within(attic).getByText('No data')).toBeTruthy()
    expect(screen.queryByText('Node offline')).toBeNull()
  })

  it('a saved limit is written once and the figures are read again', async () => {
    const invalidate = renderTable()
    fireEvent.click(
      within(await rowOf('AI models (Garage)')).getByRole('button', { name: /^Edit/ }),
    )
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(await within(dialog).findByRole('spinbutton'), {
      target: { value: '8' },
    })
    // The lead of an ordinary location would offer a state and a discard.
    expect(within(dialog).queryByText('Active')).toBeNull()
    expect(h.update).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1))
    expect(h.update.mock.calls[0]?.[0]).toMatchObject({
      id: 'models:garage',
      values: { minFreeGb: 8 },
    })
    // The name was not edited: sending it would make a name of the system a person's.
    expect(h.update.mock.calls[0]?.[0]).not.toHaveProperty('name')
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [['storage', 'listLocations']] }),
    )
  })
})
