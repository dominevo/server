/**
 * `<DeviceExportPanel>` with actions and notification targets (D968): the SAME
 * table, extra rows, and only for the kinds the exporter answered.
 *
 * Pinned here:
 *  1. Action and notifier rows appear beside the devices, with the same
 *     Expose / Exposed toggle, which goes through `exposeEntity` /
 *     `unexposeEntity` (never the device mutations).
 *  2. The type filter gains "Action" / "Notifier" only for a supported kind.
 *  3. An UNANSWERED kinds list is unknown, not "supports nothing": devices
 *     only, no extra filter entry, and the action / target lists are not even
 *     asked.
 *  4. A refused expose is named on screen, with the entity (not a device id).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface EntityMutationInput {
  readonly entity: {
    readonly kind: string
    readonly actionId?: string
    readonly targetId?: string
  }
  readonly nodeId: string
  readonly addonId: string
}

const exposeEntityCalls: EntityMutationInput[] = []
const unexposeEntityCalls: EntityMutationInput[] = []
const deviceExposeCalls: unknown[] = []
const pickableAsked: { kinds: readonly string[]; enabled: boolean }[] = []
let pickableUnreadable: readonly string[] = []
let pickableFailure = false
let pickablePhone = false
let entityKinds: readonly string[] | undefined = ['device', 'action', 'notifier']
let exposedEntities: readonly unknown[] = []
let exposeEntityFailure: string | null = null

const DEVICES = [
  {
    id: 1,
    stableId: 'reolink:aaa',
    addonId: 'provider-reolink',
    type: 'camera',
    name: 'Garden cam',
    online: true,
    disabled: false,
    parentDeviceId: null,
  },
]

vi.mock('../../generated/system-hooks', () => ({
  useDeviceExportGetStatus: () => ({
    data: { linkState: 'linked', exposedDeviceCount: 0 },
    isLoading: false,
  }),
  useDeviceExportListExposedDevices: () => ({ data: [], isLoading: false }),
  useDeviceExportListInstances: () => ({
    data: [{ instanceId: 'export-x', name: 'X', enabled: true }],
    isLoading: false,
  }),
  useDeviceExportListSupportedDeviceKinds: () => ({
    data: ['camera'],
    isLoading: false,
  }),
  useDeviceExportListSupportedEntityKinds: () => ({
    data: entityKinds,
    isLoading: false,
  }),
  useDeviceExportListExposedEntities: () => ({
    data: exposedEntities,
    isLoading: false,
  }),
  useDeviceManagerListAll: () => ({ data: DEVICES, isLoading: false }),
  useIntegrationsList: () => ({ data: undefined, isLoading: false }),
  usePickableEntitiesList: (
    input: { kinds: readonly string[] },
    options?: { enabled?: boolean },
  ) => {
    pickableAsked.push({
      kinds: input.kinds,
      enabled: options?.enabled !== false,
    })
    if (options?.enabled === false) return { data: undefined, isLoading: false, isError: false }
    if (pickableFailure) return { data: undefined, isLoading: false, isError: true }
    const entries = [
      {
        kind: 'action',
        actionId: 'internal:a',
        name: 'Open gate',
        source: 'internal',
        stepCount: 1,
      },
      {
        kind: 'notifier',
        targetId: 'tg:1',
        name: 'Phone',
        targetKind: 'ntfy',
        addonId: 'n',
        enabled: true,
      },
      ...(pickablePhone
        ? [
            {
              kind: 'device',
              deviceId: 5,
              name: 'My phone',
              type: 'sensor',
              addonId: 'pd',
              appTargetId: 'dominevo-app-5',
            },
          ]
        : []),
    ].filter((e) => input.kinds.includes(e.kind))
    return {
      data: { entries, unreadable: pickableUnreadable },
      isLoading: false,
      isError: false,
    }
  },
  useDeviceExportExposeDevice: () => ({
    mutateAsync: (input: unknown) => {
      deviceExposeCalls.push(input)
      return Promise.resolve(null)
    },
    isPending: false,
  }),
  useDeviceExportUnexposeDevice: () => ({
    mutateAsync: () => Promise.resolve(null),
    isPending: false,
  }),
  useDeviceExportExposeEntity: () => ({
    mutateAsync: (input: EntityMutationInput) => {
      exposeEntityCalls.push(input)
      return exposeEntityFailure === null
        ? Promise.resolve(null)
        : Promise.reject(new Error(exposeEntityFailure))
    },
    isPending: false,
  }),
  useDeviceExportUnexposeEntity: () => ({
    mutateAsync: (input: EntityMutationInput) => {
      unexposeEntityCalls.push(input)
      return Promise.resolve(null)
    },
    isPending: false,
  }),
}))

const { DeviceExportPanel } = await import('../device-export-panel')

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DeviceExportPanel addonId="export-hap" />
    </QueryClientProvider>,
  )
}

/** The Type cells of the actions and notifier rows (they list under the devices). */
function entityTypeLabels(): string[] {
  const tables = screen.getAllByRole('table')
  const entityTable = tables[tables.length - 1]
  if (entityTable === undefined || tables.length < 2) return []
  return within(entityTable)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]?.textContent?.trim() ?? '')
}

beforeEach(() => {
  exposeEntityCalls.length = 0
  unexposeEntityCalls.length = 0
  deviceExposeCalls.length = 0
  pickableAsked.length = 0
  pickableUnreadable = []
  pickableFailure = false
  entityKinds = ['device', 'action', 'notifier']
  exposedEntities = []
  exposeEntityFailure = null
})

describe('actions and notification targets in the export table', () => {
  it('shows an action and a notifier under the devices, in their own table', () => {
    renderPanel()
    expect(screen.getByText('Garden cam')).toBeTruthy()
    expect(screen.getByText('Open gate')).toBeTruthy()
    expect(screen.getByText('Phone')).toBeTruthy()
    expect(screen.getAllByRole('table')).toHaveLength(2)
  })

  it('exposes an action through exposeEntity, never through the device mutation', async () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Expose Open gate'))
    await waitFor(() => expect(exposeEntityCalls).toHaveLength(1))
    expect(exposeEntityCalls[0]).toEqual({
      instanceId: 'export-x',
      entity: { kind: 'action', actionId: 'internal:a' },
      nodeId: 'hub',
      addonId: 'export-hap',
    })
    expect(deviceExposeCalls).toHaveLength(0)
  })

  it('exposes a notification target through exposeEntity', async () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Expose Phone'))
    await waitFor(() => expect(exposeEntityCalls).toHaveLength(1))
    expect(exposeEntityCalls[0]?.entity).toEqual({
      kind: 'notifier',
      targetId: 'tg:1',
    })
  })

  it('an exposed action shows Unexpose and flips through unexposeEntity', async () => {
    exposedEntities = [
      {
        entity: { kind: 'action', actionId: 'internal:a' },
        exposedAs: 'Open gate',
      },
    ]
    renderPanel()
    fireEvent.click(screen.getByLabelText('Unexpose Open gate'))
    await waitFor(() => expect(unexposeEntityCalls).toHaveLength(1))
    expect(unexposeEntityCalls[0]?.entity).toEqual({
      kind: 'action',
      actionId: 'internal:a',
    })
  })

  it('names a refused entity on screen', async () => {
    exposeEntityFailure = 'export-hap: action does not exist'
    renderPanel()
    fireEvent.click(screen.getByLabelText('Expose Open gate'))
    await waitFor(() => expect(screen.getByText(/Failed: Open gate/)).toBeTruthy())
    expect(screen.getByText(/action does not exist/)).toBeTruthy()
  })

  it('labels an action and a notifier by their kind', () => {
    renderPanel()
    expect(entityTypeLabels()).toEqual(['Action', 'Notifier'])
  })
})

describe('only the kinds the exporter answered', () => {
  it('an exporter that supports actions but not notifiers shows no notifier row', () => {
    entityKinds = ['device', 'action']
    renderPanel()
    expect(screen.getByText('Open gate')).toBeTruthy()
    expect(screen.queryByText('Phone')).toBeNull()
    expect(entityTypeLabels()).toEqual(['Action'])
    expect(pickableAsked.every((a) => !a.enabled || !a.kinds.includes('notifier'))).toBe(true)
  })

  it('an UNANSWERED kinds list is unknown: devices only, nothing asked', () => {
    entityKinds = undefined
    renderPanel()
    expect(screen.getByText('Garden cam')).toBeTruthy()
    expect(screen.queryByText('Open gate')).toBeNull()
    expect(screen.queryByText('Phone')).toBeNull()
    expect(entityTypeLabels()).toEqual([])
    expect(pickableAsked.every((a) => !a.enabled)).toBe(true)
  })
})

describe('a source the single read could not answer', () => {
  it('names an unreadable notifier source instead of showing none', () => {
    pickableUnreadable = ['notifier']
    renderPanel()
    expect(screen.getByText(/could not be read right now/)).toBeTruthy()
  })

  it('names a failed read of the whole source', () => {
    pickableFailure = true
    renderPanel()
    expect(screen.getByText(/could not be read right now/)).toBeTruthy()
    expect(screen.getByText('Garden cam')).toBeTruthy()
  })

  it('says nothing when every source answered', () => {
    renderPanel()
    expect(screen.queryByText(/could not be read right now/)).toBeNull()
  })
})

describe('a phone folded into its device entry', () => {
  it('shows ONE notifier row for the phone, named after its device, asked with the devices', () => {
    pickablePhone = true
    renderPanel()
    expect(screen.getAllByText('My phone')).toHaveLength(1)
    expect(screen.getByLabelText('Expose My phone')).toBeTruthy()
    expect(pickableAsked.some((a) => a.kinds.includes('device'))).toBe(true)
  })

  it('an exposed phone target shows exposed and unexposes with its own ref', async () => {
    pickablePhone = true
    exposedEntities = [{ entity: { kind: 'notifier', targetId: 'dominevo-app-5' } }]
    renderPanel()
    fireEvent.click(screen.getByLabelText('Unexpose My phone'))
    await waitFor(() => expect(unexposeEntityCalls).toHaveLength(1))
    expect(unexposeEntityCalls[0]?.entity).toEqual({
      kind: 'notifier',
      targetId: 'dominevo-app-5',
    })
  })
})
