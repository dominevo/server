// @vitest-environment jsdom
/**
 * A select-control child on its parent's expanded rows offers the same inline
 * choice the control's own row does (compact select), beside the other quick controls.
 */
import { buildHeroModel, DeviceType, projectDeviceRow } from '@dominevo/types'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rowModels: { status: 'pending' } as Record<string, unknown>,
}))
vi.mock('../../../generated/system-hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../generated/system-hooks')>()),
  useHeroLayoutGetRowModels: () => ({ ...h.rowModels, refetch: async () => undefined }),
}))
vi.mock('../../hero-model/use-hero-live-refresh', () => ({ useHeroLiveRefresh: () => undefined }))
vi.mock('../../../contexts/system-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../contexts/system-context')>()),
  useTrpcClient: () => ({
    deviceManager: { getBindings: { query: async () => ({ entries: [] }) } },
  }),
}))
vi.mock('../../../hooks/use-device-proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/use-device-proxy')>()),
  useDeviceState: () => undefined,
}))
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({ dev: null, cap: null, slice: undefined, available: false }),
}))

import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { ChildrenAccordion } from '../children-accordion'
import type { DeviceItemDevice } from '../helpers'

afterEach(cleanup)

const child: DeviceItemDevice = {
  id: 1837,
  stableId: 's-1837',
  addonId: 'zigbee',
  type: DeviceType.Control,
  name: 'Mode',
  online: true,
  disabled: false,
  parentDeviceId: 1,
  role: null,
}

function answer(value: string): void {
  const row = projectDeviceRow(
    buildHeroModel({
      device: { id: 1837, type: DeviceType.Control, role: null, name: 'Mode', online: true },
      caps: ['control'],
      features: [],
      slices: {
        control: { kind: 'select', value, options: ['Eco', 'Comfort'], lastChangedAt: 0 },
      },
      now: 1_700_000_000_000,
      remoteCommands: null,
      access: { canActuate: true },
    }),
  )
  h.rowModels = { status: 'success', data: [row] }
}

function show(): void {
  render(
    <ChildrenAccordion
      trpc={{} as UseDeviceProxyTrpc}
      accessoryChildren={[child]}
      adoptedChildren={[]}
      onNavigate={() => undefined}
      parentName="Knob"
    />,
  )
}

describe('a select child on its parent rows', () => {
  it('offers an inline select showing the current option', async () => {
    answer('Comfort')
    show()
    const select = await waitFor(() => screen.getByRole('combobox'))
    expect(select.textContent).toBe('Comfort')
  })

  it('shows an unknown value as unknown, not the first option', async () => {
    answer('')
    show()
    const select = await waitFor(() => screen.getByRole('combobox'))
    expect(select.textContent).toBe('—')
  })
})

function showIn(): HTMLElement {
  return render(
    <ChildrenAccordion
      trpc={{} as UseDeviceProxyTrpc}
      accessoryChildren={[child]}
      adoptedChildren={[]}
      onNavigate={() => undefined}
      parentName="Knob"
    />,
  ).container
}

describe('a Control child without a choice', () => {
  it('leaves no empty gap where the select would sit', async () => {
    const row = projectDeviceRow(
      buildHeroModel({
        device: { id: 1837, type: DeviceType.Control, role: null, name: 'Mode', online: true },
        caps: ['control'],
        features: [],
        slices: { control: { kind: 'text', value: 'hi', options: [], lastChangedAt: 0 } },
        now: 1_700_000_000_000,
        remoteCommands: null,
        access: { canActuate: true },
      }),
    )
    h.rowModels = { status: 'success', data: [row] }
    const container = showIn()
    await waitFor(() => expect(screen.getByText('Mode')).toBeTruthy())
    expect(container.querySelector('.w-28')).toBeNull()
  })

  it('leaves no gap while the row model is pending', () => {
    h.rowModels = { status: 'pending' }
    expect(showIn().querySelector('.w-28')).toBeNull()
  })
})
