/**
 * The Customize tab (D676) claims one of five ANSWERED states about the
 * device's customization (D315), removes the ONE block only after a confirm,
 * and sends a composed device to its composition instead.
 *
 * Hooks are stubbed at the ui-library boundary; the i18n is real (English).
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { EMPTY_MEDIA_COMMANDS } from '@dominevo/types'

const FEEDER = {
  id: 4127,
  name: 'PetKit Fresh Element 3',
  addonId: 'provider-homeassistant',
  stableId: 'ha:device:petkit-fresh-element-3',
  type: 'pet-feeder',
  role: null,
  display: undefined,
  integrationId: 'int_ha',
}
const CAMERA = {
  ...FEEDER,
  id: 103,
  name: 'Camera porch',
  addonId: 'provider-reolink',
  stableId: 'r-103',
  type: 'camera',
  isCamera: true,
}
const COMPOSED = {
  ...FEEDER,
  id: 4603,
  name: 'Porch (composto)',
  addonId: 'composer',
  stableId: 'composed-blk-porch',
  type: 'sensor',
}

interface Query {
  readonly status: 'pending' | 'error' | 'success'
  readonly data?: unknown
  readonly error?: { readonly message: string } | null
  readonly refetch: () => Promise<unknown>
}
const device = vi.hoisted((): { current: Record<string, unknown> | null } => ({
  current: null,
}))
const customization = vi.hoisted((): { current: Query } => ({
  current: { status: 'pending', refetch: async () => undefined },
}))
/** The camera-sensors read: unanswered unless a test says otherwise. */
const cameraStatus = vi.hoisted(
  (): {
    current: { readonly status: Query['status']; readonly data?: unknown }
  } => ({
    current: { status: 'pending' },
  }),
)
/** The device's bindings: unanswered unless a test says otherwise. */
const bindings = vi.hoisted(
  (): {
    current: {
      readonly status: Query['status']
      readonly data?: unknown
      readonly error?: Query['error']
    }
  } => ({
    current: { status: 'pending' },
  }),
)
/** The composable caps for the device type: unanswered unless a test says otherwise. */
const composable = vi.hoisted(
  (): {
    current: {
      readonly status: Query['status']
      readonly data?: unknown
      readonly error?: Query['error']
    }
  } => ({
    current: { status: 'pending' },
  }),
)
/** Wireable fields (`getWireableFields`): unanswered unless a test says so. */
const wireable = vi.hoisted(
  (): {
    current: { readonly status: Query['status']; readonly data?: unknown }
  } => ({ current: { status: 'pending' } }),
)
/** The fleet read (`listAll`): unanswered unless a test says otherwise. */
const fleet = vi.hoisted(
  (): {
    current: {
      readonly status: Query['status']
      readonly data?: unknown
      readonly error?: Query['error']
    }
  } => ({ current: { status: 'pending' } }),
)
/** Live cap slices by `<deviceId>.<cap>`: unanswered unless a test says so; `'error'` is a failed read. */
const capSlices = vi.hoisted((): { current: Record<string, unknown> } => ({
  current: {},
}))
/** Linked actions (`actions.list` / `actions.getLinks`): unanswered unless a test says so. */
const actionList = vi.hoisted((): { current: { readonly data?: unknown } } => ({
  current: { data: undefined },
}))
const setLinks = vi.hoisted(() => vi.fn(async (_input: unknown) => ({})))
const actionLinks = vi.hoisted((): { current: { readonly data?: unknown } } => ({
  current: { data: undefined },
}))
/** The extension slots read (linked devices): unanswered unless a test says so. */
const linkedSlots = vi.hoisted(
  (): {
    current: { readonly status: Query['status']; readonly data?: unknown }
  } => ({
    current: { status: 'pending' },
  }),
)
/** The Remote extension's stored config and the layout templates. */
const remoteConfig = vi.hoisted(
  (): {
    current: { readonly status: Query['status']; readonly data?: unknown }
  } => ({
    current: { status: 'pending' },
  }),
)
const remoteTemplates = vi.hoisted(
  (): {
    current: { readonly status: Query['status']; readonly data?: unknown }
  } => ({
    current: { status: 'pending' },
  }),
)
const composerPresence = vi.hoisted((): { current: string } => ({
  current: 'present',
}))
/** How the device read answered; `data` is `device.current` unless pending/error. */
const deviceRead = vi.hoisted(
  (): {
    current: {
      readonly status: Query['status']
      readonly error?: Query['error']
    }
  } => ({
    current: { status: 'success' },
  }),
)
const integrations = vi.hoisted(
  (): {
    current: readonly { id: string; addonId: string; name: string }[] | undefined
  } => ({
    current: undefined,
  }),
)
const deleteMutate = vi.fn(async (_input: { readonly blockId: string }) => ({
  success: true,
}))
const confirmMock = vi.fn(async () => true)
const compositionRead = vi.hoisted((): { current: Query } => ({
  current: { status: 'pending', refetch: async () => undefined },
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  const mutation = (mutateAsync: (input: never) => Promise<unknown>) => () => ({
    mutateAsync,
    isPending: false,
  })
  return {
    ...actual,
    // The linked-trigger rows' activation history asks for traces; none is the answer these specs do not look at.
    useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
    useDeviceLabelById: (_id: number, _mode: string, fallback: string) => fallback,
    DeviceValuePicker: (props: { readonly testId?: string }) => <span data-testid={props.testId} />,
    useCoreBlocksGetCapLinks: () => ({ status: 'pending', data: undefined, error: null }),
    useDeviceManagerGetDevice: () => ({
      status: deviceRead.current.status,
      data: deviceRead.current.status === 'success' ? device.current : undefined,
      error: deviceRead.current.error ?? null,
      refetch: async () => undefined,
    }),
    useIntegrationsList: () => ({ data: integrations.current }),
    useCoreBlocksGetCustomization: () => customization.current,
    useCoreBlocksGetComposition: () => compositionRead.current,
    useCoreBlocksCreateComposition: mutation(vi.fn(async () => ({}))),
    useCoreBlocksUpdateComposition: mutation(vi.fn(async () => ({}))),
    useCoreBlocksDelete: mutation(deleteMutate),
    // The orphan branch's "Delete this device" (#704); not under test here.
    useDeviceManagerRemove: mutation(vi.fn(async () => ({}))),
    useCapabilityPresence: () => composerPresence.current,
    useConfirm: () => confirmMock,
    // The Identity section (Task 8) writes the existing authorities; not under test here.
    useDeviceManagerSetRole: () => ({ mutate: vi.fn(), isPending: false }),
    useDeviceManagerSetDisplay: () => ({ mutate: vi.fn(), isPending: false }),
    useDeviceManagerSetName: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerSetTags: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerListAreas: () => ({ data: [] }),
    useDeviceManagerSetDeviceArea: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerEnsureArea: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerSetLocation: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeviceManagerListLocations: () => ({ data: [] }),
    useDeviceManagerGetRoleDisplayDefaults: () => ({ data: { defaults: {} } }),
    useDeviceManagerSetRoleDisplayDefaults: () => ({
      mutate: vi.fn(),
      isPending: false,
    }),
    // The Presets section (Task 13) reads these facts; unanswered here, so it only says "Checking…".
    useCoreBlocksListComposableCaps: () => composable.current,
    useDeviceManagerGetBindings: () => bindings.current,
    // The provider rows (planning#815 P1b): nothing to choose here, so the section stays out of the way.
    useDeviceManagerListBindableCapsForDeviceType: () => ({ data: [], error: null }),
    useDeviceManagerSetWrapperActive: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useEventInvalidation: () => undefined,
    useDeviceManagerGetWireableFields: () => wireable.current,
    useDeviceStateGetSnapshot: () => ({ status: 'pending', data: undefined }),
    // The Advanced editor (Task 19) validates the draft on the server; not under test here.
    useCoreBlocksValidateComposition: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeviceManagerListAll: () => fleet.current,
    // The assignment cards' capability index (one query per source cap); unanswered here.
    trpc: {
      ...actual.trpc,
      useQueries: () => [],
      useUtils: () => ({ deviceExtension: { listSlots: { fetch: async () => [] } } }),
    },
    // The linked cameras of a guest: unanswered here.
    useDeviceManagerGetLinkedDevicesBatch: () => ({
      status: 'pending',
      data: undefined,
      error: null,
      refetch: async () => undefined,
    }),
    // The cards' live values (the native battery row); unanswered here.
    useSystem: () => ({ trpcClient: null }),
    useDeviceStateGetCapSlice: (input: { readonly deviceId: number; readonly capName: string }) => {
      const slice = capSlices.current[`${input.deviceId}.${input.capName}`]
      if (slice === undefined) return { status: 'pending', data: undefined, error: null }
      if (slice === 'error')
        return {
          status: 'error',
          data: undefined,
          error: { message: 'slice down' },
        }
      return { status: 'success', data: slice, error: null }
    },
    useDeviceCapSlice: () => undefined,
    // The linked-devices table calls its hooks on every device (gated by `enabled`); unanswered here.
    // The extension rows read their own configuration; unanswered here.
    useRemoteSetConfig: mutation(vi.fn(async () => ({ status: 'saved' }))),
    useFanPresetsSetPresets: mutation(vi.fn(async () => ({ status: 'saved' }))),
    useRemoteGetConfig: () => ({ ...remoteConfig.current, error: null }),
    useMediaPlayerCommandsGetCommands: () => {
      const { data, status } = remoteConfig.current
      const stored = data as { bindings?: Record<string, unknown> } | undefined
      return {
        status,
        error: null,
        data:
          stored === undefined
            ? undefined
            : { ...EMPTY_MEDIA_COMMANDS, roles: stored.bindings ?? {} },
      }
    },
    useMediaPlayerCommandsDescribe: () => {
      const { data, status } = remoteConfig.current
      const stored = data as { bindings?: Record<string, unknown> } | undefined
      return {
        status,
        error: null,
        data:
          stored === undefined
            ? undefined
            : {
                roles: Object.keys(stored.bindings ?? {}).map((role) => ({
                  role,
                  resolution: 'override' as const,
                  label: role,
                })),
                power: 'none' as const,
                sources: [],
              },
      }
    },
    useMediaPlayerCommandsSetCommands: mutation(vi.fn(async () => ({ status: 'saved' }))),
    useTemplateList: () => ({ ...remoteTemplates.current, error: null }),
    useFanPresetsGetPresets: () => ({
      status: 'pending',
      data: undefined,
      error: null,
    }),
    useDeviceExtensionListSlots: () => ({
      status: linkedSlots.current.status,
      data: linkedSlots.current.data,
      error: null,
      refetch: async () => undefined,
    }),
    useDeviceExtensionListCandidates: () => ({
      status: 'pending',
      data: undefined,
      error: null,
    }),
    useDeviceExtensionSetSlot: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    usePickableEntitiesList: () => {
      const data = actionList.current.data
      if (!Array.isArray(data)) return { data: undefined }
      return {
        data: {
          unreadable: [],
          entries: data.map(
            (a: { id: string; name: string; readOnly: boolean; addonId: string }) => ({
              kind: 'action',
              actionId: a.id,
              name: a.name,
              source: a.readOnly ? 'addon' : 'internal',
              stepCount: 1,
              ...(a.readOnly ? { addonId: a.addonId } : {}),
            }),
          ),
        },
      }
    },
    useActionsGetLinks: () => actionLinks.current,
    useActionsSetLinks: () => ({
      mutate: vi.fn(),
      mutateAsync: setLinks,
      isPending: false,
      error: null,
    }),
    useActionsRun: () => ({ mutate: vi.fn(), isPending: false }),
    // The Motion card (Task 15) writes the camera-sensors setting; not under test here.
    usePipelineOrchestratorSetCameraSensors: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    usePipelineOrchestratorApplyDeviceSettingsPatch: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useAddonSettingsGetDeviceSettings: () => ({
      status: 'pending',
      data: undefined,
    }),
    usePipelineOrchestratorGetCameraStatus: () => ({
      status: cameraStatus.current.status,
      data: cameraStatus.current.data,
      refetch: async () => undefined,
    }),
  }
})

// The remote editor talks to tRPC; the media-player test below is about the scalar cards.
// "Used by" has its own spec (`customize-kind-contract.spec`); here the table only proves it has no usage to show.
vi.mock('../kinds/UsedByRows', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../kinds/UsedByRows')>()
  return {
    ...actual,
    useUsedBy: (
      target: import('@dominevo/types').DeviceInfo,
    ): import('../kinds/UsedByRows').UsedByState => ({
      device: target,
      lines: [],
      busy: false,
      remove: () => undefined,
    }),
  }
})

// Their own specs cover them; here they are only proved to sit in this tab.
vi.mock('../../DeviceOwnerCard', () => ({
  DeviceOwnerCard: (props: { readonly deviceId: number }) => (
    <div data-testid="owner-card">{props.deviceId}</div>
  ),
}))
vi.mock('../../forms/DeviceFormCard', () => ({
  DeviceFormCard: (props: { readonly device: { readonly id: number } }) => (
    <div data-testid="form-card">{props.device.id}</div>
  ),
}))
vi.mock('../../MigrateDeviceCard', () => ({
  MigrateDeviceCard: (props: { readonly deviceId: number }) => (
    <div data-testid="migrate-card">{props.deviceId}</div>
  ),
}))

vi.mock('../../../remote/RemoteConfigDialog', () => ({
  RemoteConfigDialog: () => <div data-testid="remote-editor" />,
}))

// The "Triggered by" rows have their own spec (`useDeviceLinks.target`); here they are only proved to be
// rows of the Customize table, for the device it customizes.
const triggers = vi.hoisted((): { current: 'none' | 'some' } => ({ current: 'none' }))
vi.mock('../triggers/useDeviceLinks', () => {
  const none: import('../triggers/link-lines').LinkSideState = {
    lines: [],
    canAdd: false,
    busy: false,
    openAdd: () => undefined,
    openEdit: () => undefined,
    actionLabelOf: (row) => row.action.actionId,
    setEnabled: () => undefined,
    unlink: () => undefined,
    dialog: null,
  }
  return {
    useDeviceLinks: (target: {
      readonly id: number
    }): import('../triggers/useDeviceLinks').DeviceLinks => ({
      controls: none,
      triggeredBy: {
        ...none,
        lines:
          triggers.current === 'none'
            ? []
            : [
                { kind: 'triggerSection' },
                {
                  kind: 'triggerEntry',
                  side: 'target',
                  row: {
                    key: `b:${target.id}`,
                    blockId: 'b',
                    deviceId: 12,
                    otherDeviceId: 12,
                    otherSources: 0,
                    stateText: null,
                    action: { actionId: 'switch.toggle' },
                    onForSeconds: null,
                    onForAreaEmpty: false,
                    onForSourceEnds: false,
                    sourceEnd: 'other',
                    area: null,
                    condition: null,
                    enabled: true,
                    flagged: false,
                    filter: { kind: 'custom' },
                    name: `Pulsante for ${target.id}`,
                    detail: null,
                    type: 'button',
                  },
                },
                {
                  kind: 'triggerEntry',
                  side: 'target',
                  row: {
                    key: `c:${target.id}`,
                    blockId: 'c',
                    deviceId: 13,
                    otherDeviceId: 13,
                    otherSources: 0,
                    stateText: null,
                    action: { actionId: 'switch.toggle' },
                    onForSeconds: null,
                    onForAreaEmpty: false,
                    onForSourceEnds: false,
                    sourceEnd: 'other',
                    area: null,
                    condition: null,
                    enabled: true,
                    flagged: false,
                    filter: { kind: 'custom' },
                    name: `Sensore for ${target.id}`,
                    detail: null,
                    type: 'sensor',
                  },
                },
              ],
      },
    }),
  }
})

const { CustomizeTab } = await import('../CustomizeTab')

/** jsdom implements neither `<dialog>.showModal()` nor `.close()`. */
function stubDialog(): void {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
  }
}

function renderTab(): void {
  stubDialog()
  const id = device.current?.['id']
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>
  )
  render(wrap(<CustomizeTab deviceId={typeof id === 'number' ? id : 0} />))
}

function loadedRead(
  target: { addonId: string; stableId: string },
  features: readonly object[],
): unknown {
  return {
    state: 'loaded',
    view: {
      block: {
        id: 'blk-feeder',
        name: 'customize:x',
        code: '',
        enabled: true,
        createdAt: 1,
        updatedAt: 7,
        createdBy: 'admin',
        status: 'running',
        lastChangedAt: 1,
        source: {
          kind: 'composition',
          composition: {
            target: { kind: 'existing', device: target },
            features,
          },
        },
      },
      state: { kind: 'answered', state: null },
    },
  }
}

const PRESENT: Query = {
  status: 'success',
  data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [
    {
      kind: 'fields',
      cap: 'battery',
      fields: { level: { kind: 'expression', expr: 'null', bindings: {} } },
    },
  ]),
  refetch: vi.fn(async () => undefined),
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  triggers.current = 'none'
  device.current = FEEDER
  deviceRead.current = { status: 'success' }
  integrations.current = undefined
  customization.current = {
    status: 'pending',
    refetch: vi.fn(async () => undefined),
  }
  composerPresence.current = 'present'
  cameraStatus.current = { status: 'pending' }
  bindings.current = { status: 'pending' }
  composable.current = { status: 'pending' }
  fleet.current = { status: 'pending' }
  wireable.current = { status: 'pending' }
  capSlices.current = {}
  linkedSlots.current = { status: 'pending' }
  actionList.current = { data: undefined }
  actionLinks.current = { data: undefined }
  remoteConfig.current = { status: 'pending' }
  remoteTemplates.current = { status: 'pending' }
  deleteMutate.mockClear()
  setLinks.mockClear()
  confirmMock.mockClear()
})

const REMAINING = {
  kind: 'from' as const,
  source: { addonId: 'provider-homeassistant', stableId: 'sensor.filter' },
  cap: 'numeric-sensor',
  fieldPath: 'value',
}

function batteryFeature(): object {
  return { kind: 'fields', cap: 'battery', fields: { level: REMAINING } }
}

function consumablesFeature(): object {
  return {
    kind: 'fields',
    cap: 'consumables',
    fields: {},
    items: {
      essiccante: { label: 'Essiccante', fields: { level: REMAINING } },
    },
  }
}

describe('CustomizeTab — what it may claim (D315)', () => {
  it('pending never says "not customized"', () => {
    renderTab()
    expect(screen.getByText("Reading this device's customization…")).toBeTruthy()
    expect(screen.queryByText(/not customized/i)).toBeNull()
  })
  it('a failed read shows its reason, never "not customized"', () => {
    customization.current = {
      status: 'error',
      error: { message: 'FORBIDDEN' },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.getByText(/FORBIDDEN/)).toBeTruthy()
    expect(screen.queryByText(/not customized/i)).toBeNull()
  })
  it('a table that has not loaded says so', () => {
    customization.current = {
      status: 'success',
      data: { state: 'not-loaded', reason: 'core_blocks has not loaded yet' },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.getByText(/core_blocks has not loaded yet/)).toBeTruthy()
    expect(screen.queryByText(/not customized/i)).toBeNull()
  })
  it('an answered absence is not a status line, and offers no removal', () => {
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.queryByText(/not customized/i)).toBeNull()
    expect(screen.queryByText(/Reading this device's customization/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove customization' })).toBeNull()
  })
  it('carries the "Triggered by" rows of the device it customizes, inside the one table', () => {
    triggers.current = 'some'
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const id = device.current?.['id']
    const table = screen.getByTestId('customize-table')
    expect(within(table).getByText('Triggered by')).toBeTruthy()
    expect(within(table).getByText(`Pulsante for ${String(id)}`)).toBeTruthy()
    // No section card of its own beside the table.
    expect(screen.queryByRole('heading', { name: 'Triggered by' })).toBeNull()
  })

  it('searches and filters the device entries of the table by name and by type', () => {
    triggers.current = 'some'
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const id = String(device.current?.['id'])
    const table = screen.getByTestId('customize-table')
    fireEvent.change(screen.getByPlaceholderText('Search a device'), {
      target: { value: 'Sensore' },
    })
    expect(within(table).queryByText(`Pulsante for ${id}`)).toBeNull()
    expect(within(table).getByText(`Sensore for ${id}`)).toBeTruthy()
    // The section line stays: the table keeps its shape while the entries narrow.
    expect(within(table).getByText('Triggered by')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Search a device'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /^button/i }))
    expect(within(table).getByText(`Pulsante for ${id}`)).toBeTruthy()
    expect(within(table).queryByText(`Sensore for ${id}`)).toBeNull()
  })

  it('a present customization shows its block status', () => {
    customization.current = PRESENT
    renderTab()
    expect(screen.getByText('Customization active')).toBeTruthy()
  })
  it('an absent composer is said, not hidden; an unanswered one says nothing', () => {
    composerPresence.current = 'absent'
    renderTab()
    expect(screen.getByRole('alert').textContent ?? '').toMatch(/composer is not running/)
    composerPresence.current = 'pending'
    renderTab()
    expect(screen.getAllByRole('alert').length).toBe(1)
  })
})

describe('CustomizeTab — the device read (D315)', () => {
  it('a pending read is loading', () => {
    deviceRead.current = { status: 'pending' }
    renderTab()
    expect(screen.getByText('Loading the device…')).toBeTruthy()
  })
  it('a failed read shows its reason, never "loading" forever', () => {
    deviceRead.current = {
      status: 'error',
      error: { message: 'UNAUTHORIZED' },
    }
    renderTab()
    expect(screen.getByText('The device could not be read')).toBeTruthy()
    expect(screen.getByText(/UNAUTHORIZED/)).toBeTruthy()
    expect(screen.queryByText('Loading the device…')).toBeNull()
  })
  it('an answered null says there is no such device', () => {
    device.current = null
    renderTab()
    expect(screen.getByText('No device 0 exists.')).toBeTruthy()
    expect(screen.queryByText('Loading the device…')).toBeNull()
  })
})

describe('CustomizeTab — layout (spec §5)', () => {
  const NONE: Query = {
    status: 'success',
    data: { state: 'loaded', view: null },
    refetch: vi.fn(async () => undefined),
  }
  const top = (el: HTMLElement): number => {
    const all = [...document.body.querySelectorAll('*')]
    return all.indexOf(el)
  }
  it('an uncustomized device has no status line and no "every field comes from" sentence', () => {
    customization.current = NONE
    renderTab()
    expect(screen.queryByText(/every field comes from/i)).toBeNull()
    expect(screen.queryByText(/not customized/i)).toBeNull()
    expect(screen.queryByText(/Loading integration/)).toBeNull()
  })
  it('there is no presets section and no explanatory remove hint', () => {
    customization.current = PRESENT
    renderTab()
    expect(screen.queryByRole('heading', { name: /presets/i })).toBeNull()
    expect(screen.queryByText(/Quick presets/i)).toBeNull()
    expect(screen.queryByText(/restores the device exactly/i)).toBeNull()
  })
  it('the order is identity, status, then cards — no footer Advanced link', () => {
    customization.current = PRESENT
    renderTab()
    const identity = screen.getAllByText('Area')[0] as HTMLElement
    const status = screen.getByText('Customization active')
    const table = screen.getByRole('heading', { name: 'Customizations' })
    const order = [identity, status, table].map(top)
    expect(order).toEqual([...order].sort((x, y) => x - y))
    expect(screen.queryByRole('heading', { name: 'What changes on the device' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove customization' })).toBeNull()
    expect(screen.queryByTestId('customize-advanced')).toBeNull()
  })
  it('a stored battery stays off the tab when it is not offered; a stored consumable array stays so it can be removed', () => {
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [
        batteryFeature(),
        consumablesFeature(),
      ]),
    }
    renderTab()
    expect(screen.getByTestId('customize-table').textContent).not.toMatch(/Battery/)
    expect(screen.getByTestId('customize-table').textContent).toMatch(/Consumables/)
    expect(screen.queryByText('battery.level')).toBeNull()
  })
  it('pending or failed facts speak no preset sentence — the presets are gone (task 7 L5, task 15 L2)', () => {
    customization.current = PRESENT
    renderTab()
    expect(document.body.textContent ?? '').not.toMatch(/presets|could not be checked: /i)
    bindings.current = { status: 'error', error: { message: 'bindings down' } }
    composable.current = { status: 'error', error: { message: 'caps down' } }
    renderTab()
    expect(document.body.textContent ?? '').not.toMatch(/presets/i)
  })
  const hand = { kind: 'expression' as const, expr: '0', bindings: {} }
  const ANOTHER_FORMULA = [
    {
      heading: 'Doorbell',
      cap: 'doorbell',
      manage: 'customize-manage-doorbell.pressed',
      feature: (): object => ({
        kind: 'fields',
        cap: 'doorbell',
        enabled: true,
        fields: { pressCountSinceStart: hand },
      }),
    },
    {
      heading: 'Battery',
      cap: 'battery',
      manage: null,
      feature: (): object => ({
        kind: 'fields',
        cap: 'battery',
        fields: { level: hand },
      }),
    },
    {
      heading: 'Consumables',
      cap: 'consumables',
      manage: 'customize-manage-consumables.items',
      feature: (): object => ({
        kind: 'fields',
        cap: 'consumables',
        fields: {},
        items: { filtro: { label: 'Filtro', fields: { status: hand } } },
      }),
    },
  ] as const
  it.each(
    ANOTHER_FORMULA,
  )("the $heading row's another-formula entry opens the formula dialog and leaves the row", async ({
    heading,
    cap,
    manage,
    feature,
  }) => {
    const host = cap === 'doorbell' ? CAMERA : FEEDER
    device.current = host
    composable.current = { status: 'success', data: { caps: [{ cap }] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: host.addonId, stableId: host.stableId }, [feature()]),
    }
    renderTab()
    // A scalar row carries its pencil itself; an event or a list opens its editor first.
    if (manage !== null) {
      fireEvent.click(screen.getByTestId(manage))
      fireEvent.click(screen.getAllByRole('button', { name: /^Formula$/ })[0] as HTMLElement)
    } else {
      fireEvent.click(screen.getByRole('button', { name: `Edit ${heading}` }))
    }
    expect(await screen.findByTestId('formula-dialog')).toBeTruthy()
    expect(screen.queryByText('1 · Target')).toBeNull()
    expect(screen.getAllByText(heading).length).toBeGreaterThan(0)
  })

  it('a dialog opened inside another keeps both open; Back closes only the inner one (planning#1069)', async () => {
    const { cap, manage, feature } = ANOTHER_FORMULA[0]
    device.current = CAMERA
    composable.current = { status: 'success', data: { caps: [{ cap }] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: CAMERA.addonId, stableId: CAMERA.stableId }, [feature()]),
    }
    renderTab()
    fireEvent.click(screen.getByTestId(manage))
    expect(window.location.search).toContain('dlg=')
    const outerOpen = screen.getAllByRole('dialog').length
    fireEvent.click(screen.getAllByRole('button', { name: /^Formula$/ })[0] as HTMLElement)
    expect(await screen.findByTestId('formula-dialog')).toBeTruthy()
    expect(window.location.search).toContain('dlg=')
    expect(window.location.search).toContain('sub2=')
    expect(screen.getAllByRole('dialog').length).toBeGreaterThan(outerOpen)
    act(() => window.history.back())
    await waitFor(() => expect(screen.queryByTestId('formula-dialog')).toBeNull())
    expect(window.location.search).toContain('dlg=')
    expect(window.location.search).not.toContain('sub2=')
    expect(screen.getAllByRole('dialog').length).toBe(outerOpen)
  })

  it('a customize dialog owns a history entry: Back closes it, the page stays (planning#1069)', async () => {
    const { heading, cap, feature } =
      ANOTHER_FORMULA.find((c) => c.manage === null) ?? ANOTHER_FORMULA[0]!
    const host = cap === 'doorbell' ? CAMERA : FEEDER
    device.current = host
    composable.current = { status: 'success', data: { caps: [{ cap }] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: host.addonId, stableId: host.stableId }, [feature()]),
    }
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${heading}` }))
    expect(await screen.findByTestId('formula-dialog')).toBeTruthy()
    expect(window.location.search).toContain('sub2=formula')
    act(() => window.history.back())
    await waitFor(() => expect(screen.queryByTestId('formula-dialog')).toBeNull())
    expect(window.location.search).toBe('')
  })
})

describe('CustomizeTab — Owner and Migrate to (planning#1009)', () => {
  const NONE: Query = {
    status: 'success',
    data: { state: 'loaded', view: null },
    refetch: vi.fn(async () => undefined),
  }
  it('a camera shows Owner and Migrate to inside Customize', () => {
    device.current = CAMERA
    customization.current = NONE
    renderTab()
    expect(screen.getByTestId('owner-card').textContent).toBe('103')
    expect(screen.getByTestId('migrate-card').textContent).toBe('103')
  })
  it('a device that is not a camera has Owner and no Migrate to', () => {
    device.current = FEEDER
    customization.current = NONE
    renderTab()
    expect(screen.getByTestId('owner-card')).toBeTruthy()
    expect(screen.getByTestId('form-card').textContent).toBe(String(FEEDER.id))
    expect(screen.queryByTestId('migrate-card')).toBeNull()
  })
})

describe('CustomizeTab — the one table', () => {
  it('lists a linked reading in its section, and offers only the unlinked ones in the picker', () => {
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'battery' }, { cap: 'power-meter' }] },
    }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [batteryFeature()]),
    }
    renderTab()
    const table = screen.getByTestId('customize-table')
    expect(table.textContent).toMatch(/Power/)
    expect(table.textContent).toMatch(/Battery/)
    fireEvent.click(screen.getByTestId('customize-table-add'))
    expect(screen.getByTestId('customize-table-add-power-meter.power')).toBeTruthy()
    expect(screen.queryByTestId('customize-table-add-battery.level')).toBeNull()
    // The whole meter from one device is its own entry (D1076), not four readings to pick one by one.
    expect(screen.getByTestId('customize-table-add-cap-link-power-meter-meter-device')).toBeTruthy()
  })
  it('opens the source-device picker once from the whole-capability menu entry', () => {
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'battery' }, { cap: 'power-meter' }] },
    }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [batteryFeature()]),
    }
    renderTab()
    fireEvent.click(screen.getByTestId('customize-table-add'))
    fireEvent.click(screen.getByTestId('customize-table-add-cap-link-power-meter-meter-device'))
    expect(screen.getByText('Pick the source device')).toBeTruthy()
  })
  it('says so when nothing applies, instead of an empty table', () => {
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.queryByTestId('customize-table-add')).toBeNull()
  })
})

describe('CustomizeTab — removal', () => {
  it('removing the last card entry deletes the ONE block after confirm and Save', async () => {
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'battery' }] },
    }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [batteryFeature()]),
    }
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }))
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1))
    // The removal is a draft: nothing is written until the tab's Save.
    const save = await screen.findByRole('button', { name: /^Save$/i })
    expect(deleteMutate).not.toHaveBeenCalled()
    fireEvent.click(save)
    await waitFor(() => expect(deleteMutate).toHaveBeenCalledWith({ blockId: 'blk-feeder' }))
  })
  it('a declined confirm deletes nothing', async () => {
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'battery' }] },
    }
    bindings.current = { status: 'success', data: { entries: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [batteryFeature()]),
    }
    confirmMock.mockResolvedValueOnce(false)
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }))
    await waitFor(() => expect(confirmMock).toHaveBeenCalled())
    expect(deleteMutate).not.toHaveBeenCalled()
  })
  it('there is no Remove customization button on the tab', () => {
    customization.current = PRESENT
    renderTab()
    expect(screen.queryByRole('button', { name: 'Remove customization' })).toBeNull()
  })
})

describe('CustomizeTab — a composed device', () => {
  it('is edited on this tab with the card editor', () => {
    device.current = COMPOSED
    compositionRead.current = {
      status: 'success',
      data: {
        state: 'loaded',
        view: {
          block: {
            id: 'blk-porch',
            name: 'Porch',
            code: '',
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            createdBy: 'admin',
            status: 'running',
            lastChangedAt: 1,
            source: {
              kind: 'composition',
              composition: {
                target: {
                  kind: 'new',
                  type: 'sensor',
                  role: 'temperature-sensor',
                },
                features: [
                  {
                    kind: 'fields',
                    cap: 'temperature-sensor',
                    fields: {
                      celsius: {
                        kind: 'from',
                        source: { addonId: 'provider-homeassistant', stableId: 'gone' },
                        cap: 'temperature-sensor',
                        fieldPath: 'celsius',
                      },
                    },
                  },
                ],
              },
            },
          },
          state: { kind: 'answered', state: { deviceId: 4603 } },
        },
      },
      refetch: vi.fn(async () => undefined),
    }
    fleet.current = { status: 'success', data: [] }
    renderTab()
    expect(screen.queryByRole('link', { name: 'Edit its composition' })).toBeNull()
    // A field group the catalog has no row for is one ROW PER FIELD of the one table, not a card
    // below it and not one blob row: the cap is the section, the field is the row.
    const table = screen.getByTestId('customize-table')
    expect(within(table).getByTestId('customize-manage-temperature-sensor.celsius')).toBeTruthy()
    expect(within(table).queryByTestId('customize-manage-offcatalog.temperature-sensor')).toBeNull()
    // Its source is not in the fleet: the row says so instead of reading as bound.
    expect(within(table).getByTestId('field-state-missing')).toBeTruthy()
    expect(screen.queryByTestId('fields-card-temperature-sensor')).toBeNull()
  })
})

describe('CustomizeTab — a composed IR media player', () => {
  const TV = {
    ...COMPOSED,
    id: 5478,
    name: 'TV salone',
    stableId: 'composed-blk-tv',
    type: 'media-player',
  }
  it('offers the running and power-meter extensions, which an IR remote cannot report itself', () => {
    device.current = TV
    bindings.current = {
      status: 'success',
      data: {
        entries: [
          { capName: 'media-player', nativeAddonId: 'composer' },
          { capName: 'power-source', nativeAddonId: 'composer' },
        ],
      },
    }
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'running-state' }, { cap: 'power-meter' }] },
    }
    compositionRead.current = {
      status: 'success',
      data: {
        state: 'loaded',
        view: {
          block: {
            id: 'blk-tv',
            name: 'TV salone',
            code: '',
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            createdBy: 'admin',
            status: 'running',
            lastChangedAt: 1,
            source: {
              kind: 'composition',
              composition: {
                target: { kind: 'new', type: 'media-player' },
                features: [],
              },
            },
          },
          state: { kind: 'answered', state: { deviceId: 5478 } },
        },
      },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    // Nothing is linked yet: both extensions are attached from the picker.
    fireEvent.click(screen.getByTestId('customize-table-add'))
    expect(screen.getByTestId('customize-table-add-running-state.running')).toBeTruthy()
    expect(screen.getByTestId('customize-table-add-power-meter.power')).toBeTruthy()
    // The meter's "Source device" link row is there from the start: one pick fills the four readings.
    expect(screen.getByTestId('cap-link-power-meter-meter-device')).toBeTruthy()
  })
})

describe('CustomizeTab — a helper device', () => {
  const SOURCE = {
    id: 77,
    name: 'Porch thermometer',
    addonId: 'provider-homeassistant',
    stableId: 'ha:device:porch-thermo',
    type: 'sensor',
    role: null,
    display: undefined,
  }
  function helperRead(): unknown {
    return {
      state: 'loaded',
      view: {
        block: {
          id: 'blk-porch',
          name: 'Porch max',
          code: '',
          enabled: true,
          createdAt: 1,
          updatedAt: 1,
          createdBy: 'admin',
          status: 'running',
          lastChangedAt: 1,
          source: {
            kind: 'composition',
            composition: {
              target: {
                kind: 'new',
                type: 'sensor',
                role: 'temperature-sensor',
              },
              features: [],
              helper: {
                kind: 'statistic',
                stat: 'max',
                window: { kind: 'rolling', span: '24h' },
                source: {
                  source: {
                    addonId: SOURCE.addonId,
                    stableId: SOURCE.stableId,
                  },
                  cap: 'temperature-sensor',
                  fieldPath: 'celsius',
                },
              },
            },
          },
        },
        state: { kind: 'answered', state: { deviceId: 4603 } },
      },
    }
  }
  function renderHelper(): void {
    device.current = COMPOSED
    fleet.current = { status: 'success', data: [SOURCE] }
    compositionRead.current = {
      status: 'success',
      data: helperRead(),
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
  }
  it('shows a read-only summary of the function and the members, with no inline step flow', () => {
    renderHelper()
    const summary = screen.getByTestId('helper-summary')
    expect(within(summary).getByText('Maximum')).toBeTruthy()
    const members = within(summary).getByTestId('helper-summary-members')
    expect(members.textContent).toContain('Porch thermometer')
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    expect(screen.queryByTestId('composed-device-editor')).toBeNull()
  })
  it('Edit opens the helper dialog with the editor and refetches on close', async () => {
    renderHelper()
    fireEvent.click(screen.getByTestId('helper-summary-edit'))
    expect(await screen.findByTestId('composed-device-editor')).toBeTruthy()
  })
})

const SENSOR = {
  ...FEEDER,
  id: 510,
  name: 'Filter life',
  addonId: 'provider-homeassistant',
  stableId: 'appliance-510',
  type: 'sensor',
}

describe('CustomizeTab — battery on a sensor (D944)', () => {
  const loadedNone: Query = {
    status: 'success',
    data: { state: 'loaded', view: null },
    refetch: vi.fn(async () => undefined),
  }
  const numericOnly = {
    status: 'success' as const,
    data: {
      entries: [{ capName: 'numeric-sensor', nativeAddonId: 'provider-homeassistant' }],
    },
  }
  function renderSensor(): void {
    device.current = SENSOR
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'battery' }] },
    }
    customization.current = loadedNone
    renderTab()
  }
  it('offers the Battery add card when native caps are known and lack battery', () => {
    bindings.current = numericOnly
    renderSensor()
    fireEvent.click(screen.getByTestId('customize-table-add'))
    expect(screen.getByTestId('customize-table-add-battery.level')).toBeTruthy()
  })
  it('hides the Battery card when the sensor already serves battery natively', () => {
    bindings.current = {
      status: 'success',
      data: {
        entries: [
          {
            capName: 'numeric-sensor',
            nativeAddonId: 'provider-homeassistant',
          },
          { capName: 'battery', nativeAddonId: 'provider-homeassistant' },
        ],
      },
    }
    renderSensor()
    expect(screen.getByTestId('customize-table').textContent ?? '').not.toMatch(/Battery/)
    expect(screen.queryByTestId('customize-table-add-battery.level')).toBeNull()
  })
})

describe('CustomizeTab — the Motion row (spec U8, D676)', () => {
  const answeredNone: Query = {
    status: 'success',
    data: { state: 'loaded', view: null },
    refetch: vi.fn(async () => undefined),
  }
  beforeEach(() => {
    customization.current = answeredNone
  })
  const motion = (): HTMLElement | null => screen.queryByText('Motion')
  it('a camera whose sensor read answered is offered the Motion row', () => {
    device.current = CAMERA
    cameraStatus.current = {
      status: 'success',
      data: { cameraSensors: { state: 'not-configured' } },
    }
    renderTab()
    expect(motion()).not.toBeNull()
  })
  it('a device that is not a camera has none', () => {
    cameraStatus.current = {
      status: 'success',
      data: { cameraSensors: { state: 'not-configured' } },
    }
    renderTab()
    expect(motion()).toBeNull()
  })
  it('a camera whose orchestrator answered without the sensors key has none, not a disabled one', () => {
    device.current = CAMERA
    cameraStatus.current = { status: 'success', data: {} }
    renderTab()
    expect(motion()).toBeNull()
  })
})

const SPREAD_ROW = (testId: string): HTMLElement => {
  const row = within(screen.getByTestId('customize-table')).getByTestId(testId).closest('tr')
  if (row === null) throw new Error(`no row for ${testId}`)
  return row
}

describe('CustomizeTab — event and extension rows carry a value and a source', () => {
  const BUTTON = { addonId: 'provider-homeassistant', stableId: 'dev-307' }
  const doorbell = (): object => ({
    kind: 'fields',
    cap: 'doorbell',
    enabled: true,
    fields: {
      lastPressedAt: {
        kind: 'expression',
        expr: 'latest(rose(active0, changed0, 2000))',
        bindings: {
          active0: {
            kind: 'from',
            source: BUTTON,
            cap: 'switch',
            fieldPath: 'on',
          },
          changed0: {
            kind: 'from',
            source: BUTTON,
            cap: 'switch',
            fieldPath: 'lastChangedAt',
          },
        },
      },
      pressCountSinceStart: {
        kind: 'expression',
        expr: 'count(lastPressedAt)',
        bindings: {
          lastPressedAt: {
            kind: 'from',
            source: { addonId: CAMERA.addonId, stableId: CAMERA.stableId },
            cap: 'doorbell',
            fieldPath: 'lastPressedAt',
          },
        },
      },
    },
  })
  function renderDoorbell(): void {
    device.current = CAMERA
    composable.current = {
      status: 'success',
      data: { caps: [{ cap: 'doorbell' }] },
    }
    bindings.current = { status: 'success', data: { entries: [] } }
    fleet.current = {
      status: 'success',
      data: [
        {
          id: 307,
          name: 'Front door button',
          ...BUTTON,
          type: 'switch',
          location: null,
        },
      ],
    }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: CAMERA.addonId, stableId: CAMERA.stableId }, [doorbell()]),
    }
    renderTab()
  }
  it('an event row shows the last event and the device it is read from', () => {
    capSlices.current = {
      '103.doorbell': {
        lastPressedAt: Date.now() - 120_000,
        pressCountSinceStart: 4,
      },
    }
    renderDoorbell()
    const row = SPREAD_ROW('customize-manage-doorbell.pressed')
    expect(row.textContent).toMatch(/Last ring/)
    expect(row.textContent).toMatch(/4 rings since restart/)
    expect(row.textContent).toMatch(/Front door button/)
    expect(row.textContent).not.toMatch(/Customized/)
  })
  it('an unanswered or failed event read says so instead of showing nothing (D315)', () => {
    capSlices.current = { '103.doorbell': 'error' }
    renderDoorbell()
    const row = SPREAD_ROW('customize-manage-doorbell.pressed')
    expect(row.textContent).toMatch(/unknown|unavailable|not available|could not/i)
    expect(row.textContent).toMatch(/Front door button/)
  })
  it('an extension row shows its configured summary and where it comes from', () => {
    device.current = { ...FEEDER, id: 55, type: 'media-player', name: 'TV' }
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    remoteConfig.current = {
      status: 'success',
      data: { bindings: { a: {}, b: {}, c: {} }, layoutTemplateId: 'tpl-1' },
    }
    remoteTemplates.current = {
      status: 'success',
      data: [{ id: 'tpl-1', name: 'Living room remote' }],
    }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const row = SPREAD_ROW('customize-manage-remote.remote')
    expect(row.textContent).toMatch(/Living room remote/)
    expect(row.textContent).not.toMatch(/Extension/)
    // the commands live on their own row: what the player can send, by status
    expect(SPREAD_ROW('customize-manage-media-player-commands.commands').textContent).toMatch(
      /0 native · 3 bound · 0 not available/,
    )
  })
  it("the remote row's pencil opens the remote editor itself, with no card in between", () => {
    device.current = { ...FEEDER, id: 55, type: 'media-player', name: 'TV' }
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    remoteConfig.current = {
      status: 'success',
      data: { bindings: { a: {} }, layoutTemplateId: 'tpl-1' },
    }
    remoteTemplates.current = { status: 'success', data: [{ id: 'tpl-1', name: 'Living room' }] }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.queryByTestId('remote-editor')).toBeNull()
    fireEvent.click(screen.getByTestId('customize-manage-remote.remote'))
    expect(screen.getByTestId('remote-editor')).toBeTruthy()
    expect(screen.queryByText('Configure')).toBeNull()
  })
  it('an extension whose read failed says unknown, not configured', () => {
    device.current = { ...FEEDER, id: 55, type: 'media-player', name: 'TV' }
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    remoteConfig.current = { status: 'error' }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const row = SPREAD_ROW('customize-manage-remote.remote')
    expect(row.textContent).toMatch(/Unknown/)
    expect(row.textContent).not.toMatch(/Not configured/)
  })
})

describe('CustomizeTab — linked devices are rows of the camera Customize table', () => {
  const slot = {
    status: 'success' as const,
    data: [
      {
        state: 'ok',
        slotRef: 'device-manager:linked-devices',
        slot: 'linked-devices',
        authority: 'device-manager:_linkedDeviceIds',
        activation: null,
        value: { slot: 'linked-devices', deviceIds: [303] },
        sources: [{ deviceId: 303, name: 'Porch light', health: 'ok' }],
      },
    ],
  }
  it('a camera lists its linked devices as rows of the Customize table, with no card of its own', () => {
    device.current = CAMERA
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    linkedSlots.current = slot
    triggers.current = 'some'
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const table = screen.getByTestId('customize-table')
    // Triggers and linked devices are both rows of the one table; no other section card exists.
    expect(within(table).getByText(/Pulsante for/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Triggered by' })).toBeNull()
    expect(table.textContent).toMatch(/Linked devices/)
    expect(screen.queryByTestId('customize-manage-linked-devices')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Linked devices' })).toBeNull()
    expect(within(table).getByText('Porch light')).toBeTruthy()
  })
  it('a non-camera shows no linked-devices rows', () => {
    device.current = FEEDER
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    linkedSlots.current = slot
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(screen.queryByRole('heading', { name: 'Linked devices' })).toBeNull()
    expect(screen.queryByText('Porch light')).toBeNull()
  })
})

describe('CustomizeTab — lists, plurals, linked actions', () => {
  it('a lists row shows the count and the item names', () => {
    composable.current = { status: 'success', data: { caps: [{ cap: 'consumables' }] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    wireable.current = { status: 'success', data: { caps: [] } }
    customization.current = {
      ...PRESENT,
      data: loadedRead({ addonId: FEEDER.addonId, stableId: FEEDER.stableId }, [
        {
          kind: 'fields',
          cap: 'consumables',
          fields: {},
          items: {
            salt: {
              label: 'Salt',
              fields: { status: { kind: 'expression', expr: '0', bindings: {} } },
            },
            rinse: {
              label: 'Rinse aid',
              fields: { status: { kind: 'expression', expr: '0', bindings: {} } },
            },
          },
        },
      ]),
    }
    renderTab()
    const row = SPREAD_ROW('customize-manage-consumables.items')
    const shown = row.querySelector('[data-testid="list-value-shown"]')
    expect(shown?.textContent).toMatch(/2 items: Salt, Rinse aid/)
    expect(row.textContent).not.toMatch(/\[object Object\]/)
    expect(row.textContent).not.toMatch(/Customized/)
  })
  it('the commands row counts the roles by status, bound ones from the draft', () => {
    device.current = { ...FEEDER, id: 55, type: 'media-player', name: 'TV' }
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    remoteConfig.current = {
      status: 'success',
      data: { bindings: { a: {} }, layoutTemplateId: null },
    }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    expect(SPREAD_ROW('customize-manage-media-player-commands.commands').textContent).toMatch(
      /0 native · 1 bound · 0 not available/,
    )
    expect(SPREAD_ROW('customize-manage-remote.remote').textContent).toMatch(/Default \(derived\)/)
  })
  it('linked actions are rows of the Customize table', () => {
    device.current = CAMERA
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    actionList.current = {
      data: [
        { id: 'internal:feed', name: 'Feed the dog', readOnly: false, addonId: 'automation' },
        { id: 'ha:movie', name: 'Movie night', readOnly: true, addonId: 'provider-homeassistant' },
      ],
    }
    actionLinks.current = { data: { deviceId: 103, actionIds: ['internal:feed', 'ha:movie'] } }
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    renderTab()
    const table = screen.getByTestId('customize-table')
    expect(table.textContent).toMatch(/Linked actions/)
    expect(table.textContent).toMatch(/Feed the dog/)
    expect(table.textContent).toMatch(/Movie night/)
    expect(table.textContent).toMatch(/Internal/)
    expect(screen.queryByTestId('linked-actions')).toBeNull()
  })
})

describe('CustomizeTab — the one draft follows the device', () => {
  const ACTIONS = [
    { id: 'internal:feed', name: 'Feed the dog', readOnly: false, addonId: 'automation' },
    { id: 'ha:movie', name: 'Movie night', readOnly: true, addonId: 'provider-homeassistant' },
  ]
  function arrange(deviceOf: typeof CAMERA): void {
    device.current = deviceOf
    composable.current = { status: 'success', data: { caps: [] } }
    bindings.current = { status: 'success', data: { entries: [] } }
    actionList.current = { data: ACTIONS }
    actionLinks.current = {
      data: { deviceId: deviceOf.id, actionIds: ['internal:feed', 'ha:movie'], updatedAt: 9 },
    }
  }

  it('a composed device keeps its linked actions in the draft: Save bar, then one write', async () => {
    const composedCamera = { ...CAMERA, id: 4604, addonId: 'composer', stableId: 'composed-cam' }
    arrange(composedCamera)
    compositionRead.current = {
      status: 'success',
      data: {
        state: 'loaded',
        view: {
          block: {
            id: 'blk-cam',
            name: 'Cam',
            code: '',
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            createdBy: 'admin',
            status: 'running',
            lastChangedAt: 1,
            source: {
              kind: 'composition',
              composition: { target: { kind: 'new', type: 'camera' }, features: [] },
            },
          },
          state: { kind: 'answered', state: { deviceId: 4604 } },
        },
      },
      refetch: vi.fn(async () => undefined),
    }
    fleet.current = { status: 'success', data: [] }
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Unlink Feed the dog' })).toBeNull(),
    )
    expect(setLinks).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /^Save$/i }))
    await waitFor(() =>
      expect(setLinks).toHaveBeenCalledWith({
        deviceId: 4604,
        actionIds: ['ha:movie'],
        expectedUpdatedAt: 9,
      }),
    )
  })

  it('a draft of device A is gone when the tab shows device B', async () => {
    const other = { ...CAMERA, id: 104, stableId: 'r-104', name: 'Camera yard' }
    arrange(CAMERA)
    customization.current = {
      status: 'success',
      data: { state: 'loaded', view: null },
      refetch: vi.fn(async () => undefined),
    }
    stubDialog()
    const wrap = (id: number): ReactNode => (
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <CustomizeTab deviceId={id} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const view = render(wrap(CAMERA.id))
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Feed the dog' }))
    await screen.findByRole('button', { name: /^Save$/i })
    arrange(other)
    view.rerender(wrap(other.id))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull())
    expect(screen.getByRole('button', { name: 'Unlink Feed the dog' })).toBeTruthy()
  })
})
