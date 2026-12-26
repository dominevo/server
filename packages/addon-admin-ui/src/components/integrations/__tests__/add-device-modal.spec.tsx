// @vitest-environment jsdom
/**
 * The ONE Add device modal: the manual tab exists only when the provider
 * declares a creation form, the network list is one row per device whichever
 * source saw it, and a candidate that needs parameters asks for them before it
 * is adopted.
 */
import { DeviceType } from '@dominevo/types'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  creationType: 'container' as string | null,
  /** Integrations the provider answers "no manual creation" for. */
  hubIntegrations: [] as string[],
  /** Every creation-type question asked, for the one that matters. */
  typeAsked: [] as { addonId: string; integrationId?: string }[],
  schema: {
    sections: [
      {
        id: 's',
        fields: [
          { type: 'text', key: 'host', label: 'Host', required: true },
          {
            type: 'password',
            key: 'encryptionKey',
            label: 'API encryption key',
          },
        ],
      },
    ],
  } as { sections: { id: string; fields: unknown[] }[] },
  scan: [] as unknown[],
  proposals: [] as unknown[],
  dismissed: [] as unknown[],
  /** Every input the proposal list was asked with. */
  proposalsAsked: [] as { integrationId?: string; dismissed?: boolean }[],
  scanMutate: vi.fn(),
  restore: vi.fn().mockResolvedValue({ restored: true }),
  adoption: [] as unknown[],
  /** Devices the hub already holds. */
  devices: [] as { id: number; stableId: string }[],
  /** What each query has answered: the single list never reads a pending one as "none". */
  proposalsAnswer: 'answered' as 'pending' | 'answered' | 'failed',
  devicesAnswer: 'answered' as 'pending' | 'answered' | 'failed',
  adopt: vi.fn().mockResolvedValue({}),
  /** Whether the provider's creation type has answered. */
  creationAnswer: 'answered' as 'pending' | 'answered',
  /** Renders of the network scan panel's discover hook: zero means the panel never mounted. */
  discoverRenders: 0,
  /** Every call of the adoption candidate list, by addon: a non-adoption provider must never be asked. */
  adoptionAsked: [] as string[],
}))

const hit = (stableId: string, host: string, extra: Record<string, unknown> = {}) => ({
  stableId,
  type: 'container',
  suggestedName: stableId,
  prefilledConfig: { host },
  ...extra,
})

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceManagerProviderCreationType: (input: { addonId: string; integrationId?: string }) => (
      state.typeAsked.push(input),
      {
        data: {
          deviceType:
            input.integrationId !== undefined && state.hubIntegrations.includes(input.integrationId)
              ? null
              : state.creationType,
        },
        isLoading: state.creationAnswer === 'pending',
        isError: false,
        isSuccess: state.creationAnswer === 'answered',
      }
    ),
    // A provider with no creation type has no creation form either.
    useDeviceManagerGetCreationSchema: () => ({
      data: state.creationType === null ? undefined : state.schema,
      isLoading: false,
      isError: false,
      isSuccess: true,
    }),
    useDeviceManagerTestCreationField: () => ({ mutateAsync: vi.fn() }),
    useDeviceManagerCreateDevice: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeviceManagerAdoptDevice: () => ({
      mutateAsync: state.adopt,
      isPending: false,
    }),
    useDeviceManagerAdoptionStartJob: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeviceManagerDiscoverProvider: () => (
      state.discoverRenders++,
      {
        mutate: state.scanMutate,
        isPending: false,
        isError: false,
        data: { candidates: state.scan },
      }
    ),
    useDeviceManagerProviderDiscoveryParamsSchema: () => ({
      data: null,
      isLoading: false,
    }),
    useDeviceManagerListDiscoveryProposals: (input: {
      integrationId?: string
      dismissed?: boolean
    }) => (
      state.proposalsAsked.push(input),
      {
        data:
          state.proposalsAnswer === 'answered'
            ? { proposals: input.dismissed === true ? state.dismissed : state.proposals }
            : undefined,
        isSuccess: state.proposalsAnswer === 'answered',
        isError: state.proposalsAnswer === 'failed',
        refetch: vi.fn(),
      }
    ),
    useDeviceManagerRestoreDiscoveryProposal: () => ({ mutateAsync: state.restore }),
    useDeviceManagerAdoptionListCandidates: (args: { addonId: string }) => (
      state.adoptionAsked.push(args.addonId),
      {
        data: { candidates: state.adoption },
        isError: false,
      }
    ),
    useDeviceManagerAdoptionListCandidateFilters: () => ({
      data: { filters: [] },
      isError: false,
    }),
    useIntegrationsGetAvailableTypes: () => ({ data: [] }),
    useDeviceManagerAdoptionRefresh: () => ({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeviceManagerListAll: () => ({
      data: state.devicesAnswer === 'answered' ? state.devices : undefined,
      isLoading: state.devicesAnswer === 'pending',
      isSuccess: state.devicesAnswer === 'answered',
      isError: state.devicesAnswer === 'failed',
    }),
    useLocalNetworkGetScanSubnets: () => ({
      data: { subnets: [] },
      refetch: vi.fn(),
    }),
    useLocalNetworkSetScanSubnets: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    LogStream: () => null,
  }
})

import { AddDeviceModal, type PairingTab } from '../AddDeviceModal'

function LocationProbe() {
  const location = useLocation()
  return <p data-testid="location">{location.pathname + location.search}</p>
}

type ModalProps = {
  childrenOnly?: boolean
  scanFailure?: string
  kind?: 'device-adoption' | 'device-provider'
  canScan?: boolean | null
  integrationId?: string
  pairing?: PairingTab
  onSetUpIntegration?: (addonId: string) => void
}

function modalTree(props: ModalProps) {
  return (
    <MemoryRouter>
      <AddDeviceModal
        addonId="provider-esphome"
        integrationId={props.integrationId ?? 'int_1'}
        kind={props.kind ?? 'device-provider'}
        canScan={props.canScan === undefined ? true : props.canScan}
        {...(props.scanFailure !== undefined ? { scanFailure: props.scanFailure } : {})}
        onClose={vi.fn()}
        {...(props.childrenOnly === true ? { childrenOnly: true } : {})}
        {...(props.pairing !== undefined ? { pairing: props.pairing } : {})}
        {...(props.onSetUpIntegration !== undefined
          ? { onSetUpIntegration: props.onSetUpIntegration }
          : {})}
      />
      <LocationProbe />
    </MemoryRouter>
  )
}

function renderModalAtDefault(props: ModalProps = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrap = (p: ModalProps) => (
    <QueryClientProvider client={client}>{modalTree(p)}</QueryClientProvider>
  )
  const utils = render(wrap(props))
  return { ...utils, update: (next: ModalProps) => utils.rerender(wrap(next)) }
}

/** The network list is the second tab now: most specs here are about it, so they open it. */
function renderModal(props: ModalProps = {}) {
  const utils = renderModalAtDefault(props)
  const network = screen.queryByRole('tab', { name: 'Found on the network' })
  if (network !== null && props.pairing === undefined) fireEvent.click(network)
  return utils
}

const adoptionEntry = (id: string, name: string) => ({
  childNativeId: id,
  name,
  alreadyAdopted: false,
  adoptedDeviceId: null,
  type: 'container',
  children: [],
  metadata: {},
})

describe('AddDeviceModal', () => {
  beforeEach(() => {
    state.creationType = DeviceType.Container
    state.schema = {
      sections: [
        {
          id: 's',
          fields: [
            { type: 'text', key: 'host', label: 'Host', required: true },
            {
              type: 'password',
              key: 'encryptionKey',
              label: 'API encryption key',
            },
          ],
        },
      ],
    }
    state.hubIntegrations = []
    state.typeAsked = []
    state.scan = []
    state.proposals = []
    state.dismissed = []
    state.proposalsAsked = []
    state.scanMutate.mockClear()
    state.adoption = []
    state.devices = []
    state.proposalsAnswer = 'answered'
    state.devicesAnswer = 'answered'
    state.creationAnswer = 'answered'
    state.discoverRenders = 0
    state.adoptionAsked = []
    state.adopt.mockClear()
  })

  it('offers both flows as tabs when the provider declares a creation form', () => {
    renderModal()
    expect(screen.getByRole('tab', { name: 'Found on the network' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Enter parameters' })).toBeTruthy()
  })

  it('draws no tab and mounts no panel while the creation form is still being asked', () => {
    state.creationAnswer = 'pending'
    const { update } = renderModalAtDefault()
    expect(screen.queryByRole('tab')).toBeNull()
    // The network panel never mounted, so no scan could have started behind the question.
    expect(state.discoverRenders).toBe(0)
    state.creationAnswer = 'answered'
    update({})
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Enter parameters',
      'Found on the network',
    ])
    expect(
      screen.getByRole('tab', { name: 'Enter parameters' }).getAttribute('aria-selected'),
    ).toBe('true')
  })

  it('lists Enter parameters first and opens on it, the network scan second', () => {
    renderModalAtDefault()
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent)
    expect(tabs).toEqual(['Enter parameters', 'Found on the network'])
    expect(
      screen.getByRole('tab', { name: 'Enter parameters' }).getAttribute('aria-selected'),
    ).toBe('true')
    expect(screen.queryByRole('button', { name: 'Scan now' })).toBeNull()
  })

  it('opens on the network list when the instance has no manual form', () => {
    state.creationType = null
    renderModal()
    expect(screen.getByRole('button', { name: 'Scan now' })).toBeTruthy()
  })

  describe('pairing tab', () => {
    const pairing: PairingTab = {
      label: 'Pairing code',
      render: ({ onPaired }) => (
        <div>
          <input aria-label="code" />
          <button type="button" onClick={onPaired}>
            paired
          </button>
        </div>
      ),
    }

    it('opens on the pairing tab', () => {
      renderModal({ kind: 'device-adoption', canScan: false, pairing })
      expect(screen.getByRole('tab', { name: 'Pairing code' }).getAttribute('aria-selected')).toBe(
        'true',
      )
      expect(screen.getByLabelText('code')).toBeTruthy()
    })

    it('keeps what was typed across a tab switch, and moves to the network once paired', () => {
      renderModal({ kind: 'device-adoption', canScan: false, pairing })
      fireEvent.change(screen.getByLabelText('code'), {
        target: { value: '1234' },
      })
      fireEvent.click(screen.getByRole('tab', { name: 'Found on the network' }))
      fireEvent.click(screen.getByRole('tab', { name: 'Pairing code' }))
      expect((screen.getByLabelText('code') as HTMLInputElement).value).toBe('1234')
      fireEvent.click(screen.getByRole('button', { name: 'paired' }))
      expect(
        screen.getByRole('tab', { name: 'Found on the network' }).getAttribute('aria-selected'),
      ).toBe('true')
    })
  })

  it('hides the manual tab when the provider declares no creation type', () => {
    state.creationType = null
    renderModal()
    expect(screen.queryByRole('tab', { name: 'Enter parameters' })).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.getByRole('button', { name: 'Scan now' })).toBeTruthy()
  })

  it('hides the manual tab for the integration the provider refuses it for, keeps it for another', () => {
    state.hubIntegrations = ['int_hub']
    const hub = renderModal({ integrationId: 'int_hub' })
    expect(screen.queryByRole('tab', { name: 'Enter parameters' })).toBeNull()
    hub.unmount()
    renderModal({ integrationId: 'int_default' })
    expect(screen.getByRole('tab', { name: 'Enter parameters' })).toBeTruthy()
  })

  it('hides the manual tab when the provider declares a creation type but no field', () => {
    state.schema = { sections: [] }
    renderModal()
    expect(screen.queryByRole('tab', { name: 'Enter parameters' })).toBeNull()
  })

  it('lists a device once when the scan, a proposal and the adoption list all saw it', () => {
    state.scan = [hit('esp-attic', '192.0.2.10')]
    state.proposals = [
      {
        id: 'p1',
        addonId: 'provider-esphome',
        candidate: hit('esp-attic', '192.0.2.10'),
      },
    ]
    state.adoption = [
      {
        childNativeId: 'esp-attic',
        name: 'attic',
        alreadyAdopted: false,
        type: 'container',
        children: [],
      },
    ]
    renderModal()
    expect(screen.getAllByTestId(/^network-row-/)).toHaveLength(1)
  })

  it('never asks the adoption list of a provider that has no device-adoption capability', () => {
    state.scan = [hit('esp-attic', '192.0.2.10')]
    renderModal({ kind: 'device-provider', canScan: true })
    expect(screen.getAllByTestId(/^network-row-/)).toHaveLength(1)
    expect(state.adoptionAsked).toEqual([])
  })

  it('an adoption integration that can scan keeps the whole adopt surface and adds the scan', () => {
    state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
    renderModal({ kind: 'device-adoption', canScan: true })
    expect(screen.getByRole('button', { name: 'Scan now' })).toBeTruthy()
    expect(screen.getByPlaceholderText(/search candidates/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /refresh/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /add selected/i })).toBeTruthy()
  })

  it('keeps the scan parameters collapsed, with Scan now and a failure still in view', () => {
    state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
    state.devicesAnswer = 'failed'
    renderModal({ kind: 'device-adoption', canScan: true })
    expect(screen.getByRole('button', { name: 'Scan now' })).toBeTruthy()
    expect(screen.queryByTestId('scan-subnets')).toBeNull()
    expect(screen.getByText(/device list could not be read/i)).toBeTruthy()
  })

  describe('one list for an adoption integration that can scan', () => {
    const names = () => screen.getAllByTestId('candidate-name').map((n) => n.textContent)

    it('lists a scan hit the adoption list holds once, and a hit only the scan saw next to it', () => {
      state.scan = [hit('esp-attic', '192.0.2.10'), hit('esp-new', '192.0.2.12')]
      state.adoption = [adoptionEntry('esp-attic', 'attic')]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(names()).toEqual(['attic', 'esp-new'])
      expect(screen.queryByText(/also in the adoption list/i)).toBeNull()
      // One table: the found-only row sits beside the candidate, not in a block of its own.
      expect(screen.getAllByRole('table')).toHaveLength(1)
    })

    it('a new device keeps its add action', () => {
      state.scan = [hit('esp-new', '192.0.2.12')]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByRole('button', { name: /^add$/i })).toBeTruthy()
      expect(screen.queryByTestId('adopted-mark')).toBeNull()
    })

    it('an adopted device that is found carries the badge and a link, and no action', () => {
      state.scan = [hit('esp-attic', '192.0.2.10')]
      state.adoption = [
        {
          ...adoptionEntry('esp-attic', 'attic'),
          alreadyAdopted: true,
          adoptedDeviceId: 7,
        },
      ]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByTestId('adopted-mark').textContent).toContain('Adopted')
      expect(screen.getByRole('link').getAttribute('href')).toBe('/devices/7')
      expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull()
      expect(screen.queryByRole('button', { name: /^select$/i })).toBeNull()
    })

    it('an adopted device the network does not show is still listed, marked adopted', () => {
      state.scan = []
      state.adoption = [
        {
          ...adoptionEntry('esp-gone', 'gone'),
          alreadyAdopted: true,
          adoptedDeviceId: 8,
        },
      ]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(names()).toEqual(['gone'])
      expect(screen.getByTestId('adopted-mark')).toBeTruthy()
      expect(screen.getByRole('link').getAttribute('href')).toBe('/devices/8')
    })

    it('a found device the hub already holds reads adopted and links to it', () => {
      state.scan = [hit('esp-held', '192.0.2.14')]
      state.devices = [{ id: 9, stableId: 'esp-held' }]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByTestId('adopted-mark')).toBeTruthy()
      expect(screen.getByRole('link').getAttribute('href')).toBe('/devices/9')
      expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull()
    })

    it('does not offer Add while the hub has not said which devices it holds', () => {
      state.scan = [hit('esp-held', '192.0.2.14')]
      state.devicesAnswer = 'pending'
      renderModal({ kind: 'device-adoption', canScan: true })
      const add = screen.getByRole('button', {
        name: /^add$/i,
      }) as HTMLButtonElement
      expect(add.disabled).toBe(true)
    })

    it('does not say nothing was found while the discovered proposals are still pending', () => {
      state.proposalsAnswer = 'pending'
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.queryByText(/no candidate devices found/i)).toBeNull()
    })

    it('keeps loaded adoption candidates visible while the proposals are still pending', () => {
      state.proposalsAnswer = 'pending'
      state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(names()).toEqual(['cellar'])
    })

    it('names why Add is unavailable when the hub device list could not be read', () => {
      state.scan = [hit('esp-new', '192.0.2.12')]
      state.devicesAnswer = 'failed'
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByText(/device list could not be read/i)).toBeTruthy()
    })

    it('words an empty merged list by the scan, never as no candidates', () => {
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByText(/no devices responded to the scan/i)).toBeTruthy()
      expect(screen.queryByText(/no candidate devices found/i)).toBeNull()
    })

    it('counts only the devices the scan or discovery found, not plain provider candidates', () => {
      state.scan = [hit('esp-new', '192.0.2.12')]
      state.adoption = [adoptionEntry('esp-cellar', 'cellar'), adoptionEntry('esp-loft', 'loft')]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByText('1 device found')).toBeTruthy()
    })

    it('says the proposals failed instead of an empty list when they could not be read', () => {
      state.proposalsAnswer = 'failed'
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(screen.getByText(/could not be read/i)).toBeTruthy()
      expect(screen.queryByText(/no candidate devices found/i)).toBeNull()
    })

    it('a board in both lists that needs a key shows one row and asks for the key', () => {
      state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['encryptionKey'] })]
      state.adoption = [adoptionEntry('esp-enc', 'enc')]
      renderModal({ kind: 'device-adoption', canScan: true })
      expect(names()).toEqual(['enc'])
      fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
      expect(screen.getByText('API encryption key')).toBeTruthy()
    })
  })

  it('the scan block asks for the creation type of this integration, not the addon', () => {
    state.hubIntegrations = ['int_hub']
    state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['encryptionKey'] })]
    renderModal({
      kind: 'device-provider',
      canScan: true,
      integrationId: 'int_hub',
    })
    state.typeAsked = []
    fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
    expect(state.typeAsked.length).toBeGreaterThan(0)
    expect(state.typeAsked.every((q) => q.integrationId === 'int_hub')).toBe(true)
  })

  it('a scanned board that fails to add says so and never reads as added', async () => {
    state.scan = [hit('esp-new', '192.0.2.12')]
    state.adopt.mockRejectedValueOnce(new Error('board refused the key'))
    renderModal({ kind: 'device-adoption', canScan: true })
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() => expect(screen.getByText('board refused the key')).toBeTruthy())
    expect(screen.queryByText(/^added$/i)).toBeNull()
    expect(state.adopt.mock.calls[0]?.[0]).toMatchObject({
      integrationId: 'int_1',
    })
  })

  /**
   * REGRESSION (planning#1206 #2). The failure was drawn at the top of the scrolling body,
   * out of view once the list was long: "nothing happens". It is drawn in its own banner.
   */
  it('shows an adopt failure in a banner of its own, outside the scan controls', async () => {
    state.scan = [hit('esp-new', '192.0.2.12')]
    state.adopt.mockRejectedValueOnce(new Error('Password is required'))
    renderModal({ kind: 'device-adoption', canScan: true })
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }))
    const banner = await screen.findByTestId('adopt-error')
    expect(within(banner).getByText('Password is required')).toBeTruthy()
    expect(
      within(screen.getByTestId('scan-controls')).queryByText('Password is required'),
    ).toBeNull()
  })

  it('opens the scan block when a found device needs credentials', () => {
    state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['password'] })]
    renderModal({ kind: 'device-adoption', canScan: true })
    expect(screen.getByTestId('scan-subnets')).toBeTruthy()
  })

  it('an integration that adopts only its own children says so and offers a standalone camera', () => {
    state.creationType = null
    renderModal({
      kind: 'device-provider',
      canScan: false,
      childrenOnly: true,
    })
    expect(screen.getByText(/only the devices behind it/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /standalone/i }))
    expect(screen.getByTestId('location').textContent).toBe('/integrations?setup=provider-esphome')
  })

  describe('a host that stays on its page takes "Add a standalone camera" itself', () => {
    it('the children-only notice hands over to the host and does not navigate', () => {
      state.creationType = null
      const onSetUp = vi.fn()
      renderModal({
        kind: 'device-provider',
        canScan: false,
        childrenOnly: true,
        onSetUpIntegration: onSetUp,
      })
      fireEvent.click(screen.getByRole('button', { name: /standalone/i }))
      expect(onSetUp).toHaveBeenCalledWith('provider-esphome')
      expect(screen.getByTestId('location').textContent).toBe('/')
    })

    it('the scan list: a candidate the integration cannot create hands over too', async () => {
      state.creationType = null
      state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['encryptionKey'] })]
      const onSetUp = vi.fn()
      renderModal({ kind: 'device-provider', canScan: true, onSetUpIntegration: onSetUp })
      fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
      fireEvent.click(await screen.findByRole('button', { name: /standalone/i }))
      expect(onSetUp).toHaveBeenCalledWith('provider-esphome')
      expect(screen.getByTestId('location').textContent).toBe('/')
    })

    it('the adoption list: a candidate the integration cannot create hands over too', async () => {
      state.creationType = null
      state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['encryptionKey'] })]
      state.adoption = [adoptionEntry('esp-enc', 'enc')]
      const onSetUp = vi.fn()
      renderModal({ kind: 'device-adoption', canScan: true, onSetUpIntegration: onSetUp })
      fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
      fireEvent.click(await screen.findByRole('button', { name: /standalone/i }))
      expect(onSetUp).toHaveBeenCalledWith('provider-esphome')
      expect(screen.getByTestId('location').textContent).toBe('/')
    })

    it('without a host handler it still opens the integration page', async () => {
      state.creationType = null
      state.scan = [hit('esp-enc', '192.0.2.13', { needsParams: ['encryptionKey'] })]
      renderModal({ kind: 'device-provider', canScan: true })
      fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
      fireEvent.click(await screen.findByRole('button', { name: /standalone/i }))
      expect(screen.getByTestId('location').textContent).toBe(
        '/integrations?setup=provider-esphome',
      )
    })
  })

  it('draws neither surface until the scan answer is in, so nothing remounts', () => {
    state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
    const view = renderModal({ kind: 'device-adoption', canScan: null })
    expect(screen.queryByPlaceholderText(/search candidates/i)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Scan now' })).toBeNull()
    view.update({ kind: 'device-adoption', canScan: true })
    expect(screen.getByPlaceholderText(/search candidates/i)).toBeTruthy()
    const search = screen.getByPlaceholderText(/search candidates/i)
    view.update({ kind: 'device-adoption', canScan: true })
    expect(screen.getByPlaceholderText(/search candidates/i)).toBe(search)
    expect(screen.getByRole('button', { name: 'Scan now' })).toBeTruthy()
  })

  it('an adoption integration without a scan keeps the adoption list and no scan', () => {
    state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
    renderModal({ kind: 'device-adoption', canScan: false })
    expect(screen.getByPlaceholderText(/search candidates/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Scan now' })).toBeNull()
    expect(screen.queryAllByTestId(/^network-row-/)).toHaveLength(0)
  })

  describe('inside an integration, an integration to set up is never offered', () => {
    const console_ = hit('unifi-console', '192.0.2.40', {
      setupIntegration: true,
    })
    const legacy = hit('unifi-legacy', '192.0.2.41', {
      prefilledConfig: { host: '192.0.2.41', setupIntegration: true },
    })

    it('drops a scan hit and a proposal that are integrations to set up, keeps the devices', () => {
      state.scan = [console_, legacy, hit('cam-lobby', '192.0.2.42')]
      state.proposals = [
        { id: 'p1', addonId: 'provider-esphome', candidate: console_ },
        {
          id: 'p2',
          addonId: 'provider-esphome',
          candidate: hit('cam-yard', '192.0.2.43'),
        },
      ]
      renderModal({ kind: 'device-adoption', canScan: true })
      const rows = screen.getAllByTestId(/^network-row-/)
      expect(rows.map((r) => r.getAttribute('data-testid')).sort()).toEqual([
        'network-row-cam-lobby',
        'network-row-cam-yard',
      ])
      expect(screen.queryByRole('button', { name: /set up/i })).toBeNull()
    })

    it('shows no scan and no proposal when canScan=false', () => {
      state.scan = [console_]
      state.proposals = [{ id: 'p1', addonId: 'provider-esphome', candidate: console_ }]
      state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
      renderModal({ kind: 'device-adoption', canScan: false })
      expect(screen.queryByRole('button', { name: 'Scan now' })).toBeNull()
      expect(screen.queryAllByTestId(/^network-row-/)).toHaveLength(0)
      expect(screen.getByPlaceholderText(/search candidates/i)).toBeTruthy()
    })
  })

  it('names why the scan is unavailable instead of spinning, and keeps the adoption list', () => {
    state.adoption = [adoptionEntry('esp-cellar', 'cellar')]
    renderModal({
      kind: 'device-adoption',
      canScan: false,
      scanFailure: 'describe refused',
    })
    expect(screen.getByText(/network scan is unavailable.*describe refused/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Scan now' })).toBeNull()
    expect(screen.getByPlaceholderText(/search candidates/i)).toBeTruthy()
  })

  it('shows the same reason for a non-adoption integration', () => {
    renderModal({
      kind: 'device-provider',
      canScan: false,
      scanFailure: 'describe refused',
    })
    expect(screen.getByText(/network scan is unavailable/i)).toBeTruthy()
  })

  it('ignores a proposal that belongs to another integration', () => {
    state.proposals = [
      {
        id: 'p1',
        addonId: 'provider-gree',
        candidate: hit('ac', '192.0.2.20'),
      },
    ]
    renderModal()
    expect(screen.queryAllByTestId(/^network-row-/)).toHaveLength(0)
  })

  describe.each([
    { kind: 'device-provider' as const, list: 'the standalone list' },
    { kind: 'device-adoption' as const, list: 'the single adoption list' },
  ])('what cannot be added, in $list', ({ kind }) => {
    const addedAs = { deviceId: 12, name: 'Hall camera', integration: 'Cameras' }
    const off = { kind: 'integration', integrationId: 'int_1', name: 'Boards', enabled: false }

    it('a device another integration holds names it and offers nothing', () => {
      state.scan = [hit('esp-held', '192.0.2.14', { alreadyOnboarded: true, addedAs })]
      renderModal({ kind, canScan: true })
      const link = screen.getByRole('link', { name: 'Already added as Hall camera (Cameras)' })
      expect(link.getAttribute('href')).toBe('/devices/12')
      expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull()
    })

    it('a background proposal says the same', () => {
      state.proposals = [
        { id: 'p1', addonId: 'provider-esphome', candidate: hit('esp-p', '192.0.2.15'), addedAs },
      ]
      renderModal({ kind, canScan: true })
      expect(
        screen.getByRole('link', { name: 'Already added as Hall camera (Cameras)' }),
      ).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull()
    })

    it('a device whose integration is off says so and offers nothing', () => {
      state.scan = [hit('esp-off', '192.0.2.16', { target: off, addedAs: null })]
      renderModal({ kind, canScan: true })
      expect(screen.getByText(/The integration Boards is off/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull()
    })

    it('an own device keeps its mark and its link when its integration is off', () => {
      state.scan = [
        hit('esp-own', '192.0.2.18', {
          alreadyOnboarded: true,
          onboardedDeviceId: 21,
          onboardedName: 'Attic board',
          target: off,
          addedAs: null,
        }),
      ]
      renderModal({ kind, canScan: true })
      const mark = screen.getByTestId('adopted-mark')
      const link = within(mark).getByRole('link', { name: 'Attic board' })
      expect(link.getAttribute('href')).toBe('/devices/21')
      expect(screen.queryByText(/The integration Boards is off/)).toBeNull()
    })

    it('lists what was dismissed here and restores it', async () => {
      state.dismissed = [
        {
          id: 'p9',
          addonId: 'provider-esphome',
          candidate: hit('esp-gone', '192.0.2.17'),
          dismissed: true,
        },
      ]
      renderModal({ kind, canScan: true })
      expect(screen.queryByText('esp-gone')).toBeNull()
      fireEvent.click(screen.getByText('Dismissed (1)'))
      fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
      await waitFor(() => expect(state.restore).toHaveBeenCalledWith({ id: 'p9' }))
    })
  })

  it('a candidate of the adoption list cannot be selected once the scan says another addon holds it', () => {
    state.adoption = [adoptionEntry('esp-attic', 'attic')]
    state.scan = [
      hit('esp-attic', '192.0.2.10', {
        addedAs: { deviceId: 12, name: 'Hall camera', integration: 'Cameras' },
      }),
    ]
    renderModal({ kind: 'device-adoption', canScan: true })
    expect(screen.queryByRole('button', { name: /^select$/i })).toBeNull()
    // It is there to be read: not dimmed as a device of this integration is.
    expect(screen.getByTestId('offer-block').closest('.opacity-60')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Already added as Hall camera (Cameras)' }),
    ).toBeTruthy()
  })

  it('asks the proposals and the scan for this integration', () => {
    renderModal()
    expect(state.proposalsAsked).toContainEqual({ integrationId: 'int_1' })
    expect(state.proposalsAsked).toContainEqual({ integrationId: 'int_1', dismissed: true })
    fireEvent.click(screen.getByRole('button', { name: 'Scan now' }))
    expect(state.scanMutate).toHaveBeenCalledWith({
      addonId: 'provider-esphome',
      integrationId: 'int_1',
      params: {},
    })
  })

  it('adds a candidate that needs nothing in one click, for this integration', async () => {
    state.scan = [hit('plain', '192.0.2.11')]
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() => expect(state.adopt).toHaveBeenCalledTimes(1))
    expect(state.adopt.mock.calls[0]?.[0]).toMatchObject({
      addonId: 'provider-esphome',
      integrationId: 'int_1',
    })
  })

  it('asks for the parameters of a candidate that needs them, then adopts with them', async () => {
    state.scan = [hit('enc', '192.0.2.10', { needsParams: ['encryptionKey'] })]
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /enter details/i }))
    expect(state.adopt).not.toHaveBeenCalled()
    expect(screen.getByText('API encryption key')).toBeTruthy()

    const input = document.querySelector<HTMLInputElement>('input[type="password"]')
    expect(input).not.toBeNull()
    fireEvent.change(input as HTMLInputElement, {
      target: { value: 'SECRET' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }))

    await waitFor(() => expect(state.adopt).toHaveBeenCalledTimes(1))
    const call = state.adopt.mock.calls[0]?.[0] as {
      candidate: { prefilledConfig: Record<string, unknown> }
    }
    expect(call.candidate.prefilledConfig).toMatchObject({
      host: '192.0.2.10',
      encryptionKey: 'SECRET',
    })
  })
})
