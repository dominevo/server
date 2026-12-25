import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MeshPageSnapshot } from '@dominevo/types'
import { AddonMeshPage, joinSecondsLeft } from '../AddonMeshPage'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import type { MeshPageTrpc } from '../mesh-page-client'

const NOW = 1_000_000

function snapshot(overrides: Partial<MeshPageSnapshot> = {}): MeshPageSnapshot {
  return {
    topology: {
      network: { id: 'n1', name: null, technology: 'zigbee', channel: 15, panId: 6754 },
      readAt: null,
      nodes: [
        {
          deviceId: 1,
          nodeKey: '0x01',
          label: 'Coordinator',
          transport: 'zigbee',
          role: 'coordinator',
          power: 'mains',
          online: true,
          rssi: null,
          lqi: null,
          lastReadAt: null,
        },
        {
          deviceId: 2,
          nodeKey: '0x02',
          label: 'Door sensor',
          transport: 'zigbee',
          role: 'end-device',
          power: 'battery',
          online: false,
          rssi: null,
          lqi: 80,
          lastReadAt: null,
        },
      ],
      links: [],
    },
    features: {
      supportsJoin: true,
      supportsRouterJoin: false,
      credentialKinds: [],
      supportsRemove: true,
      supportsForceRemove: true,
      supportsBlock: true,
      maxJoinDurationS: 254,
    },
    join: { open: false, closesAt: null, via: null, supportsRouterJoin: false },
    scan: { running: false, startedAt: null, finishedAt: null, result: null, error: null },
    serverNow: NOW,
    ...overrides,
  }
}

interface Call {
  readonly action: string
  readonly input: unknown
}

function fakeTrpc(answers: { snapshot: () => MeshPageSnapshot; other?: (call: Call) => unknown }): {
  trpc: MeshPageTrpc
  calls: Call[]
} {
  const calls: Call[] = []
  const trpc: MeshPageTrpc = {
    addons: {
      custom: {
        mutate: async ({ action, input }) => {
          calls.push({ action, input })
          if (action === 'meshNetworks') {
            return { networks: [{ id: 'z2m-1', name: 'Home Zigbee', connected: true }] }
          }
          if (action === 'meshSnapshot') return answers.snapshot()
          return answers.other?.({ action, input })
        },
      },
    },
  }
  return { trpc, calls }
}

function mount(trpc: MeshPageTrpc) {
  return render(
    <ConfirmDialogProvider>
      <AddonMeshPage trpc={trpc} addonId="provider-zigbee-z2m" title="Zigbee network" />
    </ConfirmDialogProvider>,
  )
}

afterEach(() => vi.useRealTimers())

describe('joinSecondsLeft', () => {
  it('counts down on the given clock and never goes negative', () => {
    expect(joinSecondsLeft(NOW + 30_000, NOW)).toBe(30)
    expect(joinSecondsLeft(NOW - 5_000, NOW)).toBe(0)
    expect(joinSecondsLeft(null, NOW)).toBeNull()
  })
})

describe('AddonMeshPage', () => {
  it('shows the network header and its nodes', async () => {
    const { trpc } = fakeTrpc({ snapshot: () => snapshot() })
    mount(trpc)
    expect(await screen.findByText('Door sensor')).toBeTruthy()
    expect(screen.getByText(/Channel 15/)).toBeTruthy()
  })

  it('starting a scan sends meshScanStart and does not wait for the scan', async () => {
    let running = false
    const { trpc, calls } = fakeTrpc({
      snapshot: () =>
        snapshot({
          scan: {
            running,
            startedAt: running ? NOW : null,
            finishedAt: null,
            result: null,
            error: null,
          },
        }),
      other: ({ action }) => {
        if (action !== 'meshScanStart') return undefined
        running = true
        return {
          scan: { running: true, startedAt: NOW, finishedAt: null, result: null, error: null },
        }
      },
    })
    mount(trpc)
    fireEvent.click(await screen.findByRole('button', { name: /Scan network/ }))
    await waitFor(() => expect(calls.filter((c) => c.action === 'meshScanStart')).toHaveLength(1))
    // The page re-reads the snapshot and shows the scan as still running; the button is disabled.
    const busy = await screen.findByRole('button', { name: /Scanning/ })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
  })

  it('offers no join control on a network without a join window', async () => {
    const base = snapshot()
    const { trpc } = fakeTrpc({
      snapshot: () => ({ ...base, features: { ...base.features, supportsJoin: false } }),
    })
    mount(trpc)
    await screen.findByText('Door sensor')
    expect(screen.queryByText('Permit join')).toBeNull()
  })

  it('an open join window counts down from the server clock', async () => {
    const { trpc } = fakeTrpc({
      snapshot: () =>
        snapshot({
          join: { open: true, closesAt: NOW + 90_000, via: null, supportsRouterJoin: false },
        }),
    })
    mount(trpc)
    await screen.findByText('Permit join')
    // serverNow is long before the browser's clock; the countdown must still read from the server's.
    expect(await screen.findByText(/Closes in (89|90) s/)).toBeTruthy()
    await act(async () => {})
  })

  it('shows no router or install-code field when the features do not offer them', async () => {
    const { trpc } = fakeTrpc({ snapshot: () => snapshot() })
    mount(trpc)
    await screen.findByText('Permit join')
    expect(screen.queryByLabelText('Join through')).toBeNull()
    expect(screen.queryByLabelText('Install code (optional)')).toBeNull()
  })

  it('sends the install code with the join request when the network takes one', async () => {
    const base = snapshot()
    const { trpc, calls } = fakeTrpc({
      snapshot: () => ({
        ...base,
        features: { ...base.features, supportsRouterJoin: true, credentialKinds: ['install-code'] },
      }),
      other: () => ({ open: true, closesAt: NOW + 60_000, via: null, supportsRouterJoin: true }),
    })
    mount(trpc)
    await screen.findByLabelText('Join through')
    fireEvent.change(screen.getByLabelText('Install code (optional)'), {
      target: { value: ' ABC-123 ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Open network/ }))
    await waitFor(() => expect(calls.some((c) => c.action === 'meshOpenJoin')).toBe(true))
    const sent = calls.find((c) => c.action === 'meshOpenJoin')
    expect(sent?.input).toEqual({
      networkId: 'z2m-1',
      durationS: 120,
      credential: { kind: 'install-code', value: 'ABC-123' },
    })
  })

  it('renames a node through meshRenameNode and mirrors it only when the box stays checked', async () => {
    const base = snapshot()
    const { trpc, calls } = fakeTrpc({
      snapshot: () => ({
        ...base,
        features: {
          ...base.features,
          supportsRename: true,
          externalRename: { label: 'Home Assistant' },
        },
      }),
      other: ({ action }) =>
        action === 'meshRenameNode' ? { renamed: true, name: 'Front door' } : undefined,
    })
    // jsdom has no modal <dialog>: the stubs let the node dialog open
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open')
    }
    mount(trpc)
    await screen.findByText('Door sensor')
    fireEvent.click(screen.getByRole('row', { name: /Door sensor/ }))
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: ' Front door ' } })
    fireEvent.click(screen.getByLabelText('Rename in Home Assistant too'))
    fireEvent.click(screen.getByRole('button', { name: /Save name/ }))
    await waitFor(() => expect(calls.some((c) => c.action === 'meshRenameNode')).toBe(true))
    expect(calls.find((c) => c.action === 'meshRenameNode')?.input).toEqual({
      networkId: 'z2m-1',
      nodeKey: expect.any(String),
      name: 'Front door',
      alsoExternal: false,
    })
  })

  it("shows the addon's own removal warning, and a node its addon could not delete stays open to retry", async () => {
    const answers = [
      { removed: true, error: 'left the network, not deleted from Dominevo' },
      { removed: true },
    ]
    const { trpc, calls } = fakeTrpc({
      snapshot: () => snapshot(),
      other: ({ action }) => (action === 'meshRemoveNode' ? answers.shift() : {}),
    })
    render(
      <ConfirmDialogProvider>
        <AddonMeshPage
          trpc={trpc}
          addonId="provider-zigbee-z2m"
          title="Zigbee network"
          removeMessage="It is also deleted from Dominevo."
        />
      </ConfirmDialogProvider>,
    )
    fireEvent.click(await screen.findByText('Door sensor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove node' }))
    expect(await screen.findByText('It is also deleted from Dominevo.')).toBeTruthy()
    const press = (): void => {
      const buttons = screen.getAllByRole('button', { name: 'Remove node' })
      fireEvent.click(buttons[buttons.length - 1]!)
    }
    press()
    expect(await screen.findByText(/not deleted from Dominevo/)).toBeTruthy()
    press()
    await waitFor(() => expect(calls.filter((c) => c.action === 'meshRemoveNode')).toHaveLength(2))
    await waitFor(() => expect(screen.queryByText('It is also deleted from Dominevo.')).toBeNull())
  })

  it('cancelling after the node left the network, with its device not deleted, reads the list again', async () => {
    let left = false
    const full = snapshot()
    const { trpc, calls } = fakeTrpc({
      snapshot: () =>
        left
          ? {
              ...full,
              topology: {
                ...full.topology,
                nodes: full.topology.nodes.filter((n) => n.nodeKey !== '0x02'),
              },
            }
          : full,
      other: ({ action }) => {
        if (action !== 'meshRemoveNode') return {}
        left = true
        return { removed: true, error: 'left the network, not deleted from Dominevo' }
      },
    })
    mount(trpc)
    fireEvent.click(await screen.findByText('Door sensor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove node' }))
    await screen.findByText(/has to be paired again/)
    const buttons = screen.getAllByRole('button', { name: 'Remove node' })
    fireEvent.click(buttons[buttons.length - 1]!)
    await screen.findByText(/not deleted from Dominevo/)
    const reads = (): number => calls.filter((c) => c.action === 'meshSnapshot').length
    const before = reads()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await waitFor(() => expect(screen.queryByText('Door sensor')).toBeNull())
  })

  it('cancelling a refused removal reads nothing again', async () => {
    const { trpc, calls } = fakeTrpc({
      snapshot: () => snapshot(),
      other: ({ action }) =>
        action === 'meshRemoveNode' ? { removed: false, error: 'did not answer' } : {},
    })
    mount(trpc)
    fireEvent.click(await screen.findByText('Door sensor'))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove node' }))
    await screen.findByText(/has to be paired again/)
    const buttons = screen.getAllByRole('button', { name: 'Remove node' })
    fireEvent.click(buttons[buttons.length - 1]!)
    await screen.findByText(/did not answer/)
    const reads = (): number => calls.filter((c) => c.action === 'meshSnapshot').length
    const before = reads()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(/did not answer/)).toBeNull())
    expect(reads()).toBe(before)
  })
})
