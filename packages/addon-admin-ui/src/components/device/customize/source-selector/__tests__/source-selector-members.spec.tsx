/**
 * The helper member picker lists only what the template accepts — the
 * catalog's `memberDeviceTypes` and `accept` caps. An incompatible device is
 * not rendered at all (not greyed out, not folded into a "not compatible" list).
 */

import type { HelperMember } from '@dominevo/types'
import { groupTemplate, sourcePickForTemplate } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { selectOption } from '../../../../../../../ui-library/src/testing/select-option'
import { SourceSelectorMembers } from '../SourceSelectorMembers'

vi.mock('../../../../../../../ui-library/src/contexts/system-context.js', () => ({
  useSystem: () => ({
    trpcClient: {
      deviceManager: {
        listAll: { query: () => new Promise(() => undefined) },
      },
      addons: { list: { query: () => new Promise(() => undefined) } },
      integrations: { list: { query: () => new Promise(() => undefined) } },
    },
  }),
}))

function fleetRow(id: number, name: string, type: string) {
  return {
    id,
    name,
    addonId: 'provider-homeassistant',
    stableId: `sensor.${id}`,
    location: 'Porch',
    type,
    parentDeviceId: null,
  }
}

const fleet = [
  fleetRow(1, 'Porch sensor', 'sensor'),
  fleetRow(2, 'Porch light', 'light'),
  fleetRow(3, 'Porch camera', 'camera'),
  fleetRow(4, 'Garden sensor', 'sensor'),
]

const template = groupTemplate('temperature')
if (template === null) throw new Error('missing template')
const pickRequest = sourcePickForTemplate(template)

const wireableByDevice = new Map<number, unknown>()

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useDeviceManagerListAll: () => ({ status: 'success', data: fleet }),
  useDeviceManagerGetWireableFields: (input: { deviceId: number }) =>
    wireableByDevice.has(input.deviceId)
      ? { status: 'success', data: wireableByDevice.get(input.deviceId) }
      : { status: 'pending' },
  useDeviceStateGetSnapshot: (input: { deviceId: number }) =>
    wireableByDevice.has(input.deviceId)
      ? {
          status: 'success',
          data: { 'temperature-sensor': { temperature: input.deviceId * 10 } },
        }
      : { status: 'pending' },
}))

vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({
    kind: 'known',
    value: new Map([
      [1, ['temperature-sensor']],
      [2, ['temperature-sensor']],
      [3, []],
      [4, ['temperature-sensor', 'climate-control']],
    ]),
  }),
}))

function renderMembers(): void {
  const template = groupTemplate('temperature')
  if (template === null) throw new Error('missing template')
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SourceSelectorMembers
        kind="members"
        request={sourcePickForTemplate(template)}
        enabled
        members={[]}
        onMembersChange={() => undefined}
        onRefuse={() => undefined}
      />
    </QueryClientProvider>,
  )
}

describe('SourceSelectorMembers', () => {
  it('renders a compatible device and leaves an incompatible one out entirely', () => {
    renderMembers()
    expect(screen.getByRole('checkbox', { name: /Porch sensor/ })).toBeTruthy()
    expect(screen.queryByText(/Porch light/)).toBeNull()
    expect(screen.queryByText(/Porch camera/)).toBeNull()
  })

  it('puts every picked member in the tray with its own field select, and changing one leaves the others', () => {
    const [first, second] = pickRequest.accept
    if (first === undefined || second === undefined) throw new Error('template needs two accepts')
    const catalogFor = (extra: boolean) => ({
      caps: [
        { cap: first.cap, fields: [{ path: first.fieldPath, kind: first.valueKind }] },
        ...(extra
          ? [{ cap: second.cap, fields: [{ path: second.fieldPath, kind: second.valueKind }] }]
          : []),
      ],
    })
    wireableByDevice.set(1, catalogFor(false))
    wireableByDevice.set(4, catalogFor(true))
    const seen: { current: readonly HelperMember[] } = { current: [] }
    function Harness(): React.ReactNode {
      const [members, setMembers] = useState<readonly HelperMember[]>([])
      seen.current = members
      return (
        <QueryClientProvider client={new QueryClient()}>
          <SourceSelectorMembers
            kind="members"
            request={pickRequest}
            enabled
            members={members}
            onMembersChange={setMembers}
            onRefuse={() => undefined}
          />
        </QueryClientProvider>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('checkbox', { name: /Porch sensor/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Garden sensor/ }))
    const tray = within(screen.getByTestId('selection-shell-tray'))
    expect(tray.getByTestId('helper-member-field-1')).toBeTruthy()
    expect(tray.getByTestId('helper-member-field-4')).toBeTruthy()
    const before = seen.current.find((m) => m.source.stableId === 'sensor.1')
    selectOption(tray.getByTestId('helper-member-field-4'), `${second.cap}.${second.fieldPath}`)
    const afterOne = seen.current.find((m) => m.source.stableId === 'sensor.1')
    const afterFour = seen.current.find((m) => m.source.stableId === 'sensor.4')
    expect(afterOne).toEqual(before)
    expect(afterOne?.cap).toBe(first.cap)
    expect(afterFour?.cap).toBe(second.cap)
  })

  it('removes a member from the tray with its X, and from the list check', () => {
    wireableByDevice.set(1, {
      caps: [
        {
          cap: pickRequest.accept[0]?.cap ?? '',
          fields: [
            {
              path: pickRequest.accept[0]?.fieldPath ?? '',
              kind: pickRequest.accept[0]?.valueKind ?? 'number',
            },
          ],
        },
      ],
    })
    const seen: { current: readonly HelperMember[] } = { current: [] }
    function Harness(): React.ReactNode {
      const [members, setMembers] = useState<readonly HelperMember[]>([])
      seen.current = members
      return (
        <QueryClientProvider client={new QueryClient()}>
          <SourceSelectorMembers
            kind="members"
            request={pickRequest}
            enabled
            members={members}
            onMembersChange={setMembers}
            onRefuse={() => undefined}
          />
        </QueryClientProvider>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('checkbox', { name: /Porch sensor/ }))
    expect(seen.current).toHaveLength(1)
    fireEvent.click(
      within(screen.getByTestId('selection-shell-tray')).getByRole('button', {
        name: /Porch sensor/,
      }),
    )
    expect(seen.current).toHaveLength(0)
    expect(
      (screen.getByRole('checkbox', { name: /Porch sensor/ }) as HTMLInputElement).checked,
    ).toBe(false)
  })

  it('refuses a pick over the maximum: onRefuse says max and the box stays unticked', () => {
    const accept = pickRequest.accept[0]
    if (accept === undefined) throw new Error('template needs an accept')
    const catalog = {
      caps: [{ cap: accept.cap, fields: [{ path: accept.fieldPath, kind: accept.valueKind }] }],
    }
    wireableByDevice.set(1, catalog)
    wireableByDevice.set(4, catalog)
    const onRefuse = vi.fn()
    function Harness(): React.ReactNode {
      const [members, setMembers] = useState<readonly HelperMember[]>([])
      return (
        <QueryClientProvider client={new QueryClient()}>
          <SourceSelectorMembers
            kind="members"
            request={{ ...pickRequest, max: 1 }}
            enabled
            members={members}
            onMembersChange={setMembers}
            onRefuse={onRefuse}
          />
        </QueryClientProvider>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('checkbox', { name: /Porch sensor/ }))
    expect(onRefuse).toHaveBeenLastCalledWith(null)
    fireEvent.click(screen.getByRole('checkbox', { name: /Garden sensor/ }))
    expect(onRefuse).toHaveBeenLastCalledWith({ code: 'max', max: 1 })
    expect(
      (screen.getByRole('checkbox', { name: /Garden sensor/ }) as HTMLInputElement).checked,
    ).toBe(false)
    expect(
      (screen.getByRole('checkbox', { name: /Porch sensor/ }) as HTMLInputElement).checked,
    ).toBe(true)
  })
})
