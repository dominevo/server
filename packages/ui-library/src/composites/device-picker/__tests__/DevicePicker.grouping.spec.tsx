/**
 * "Group by" on the admin device picker — Area (default) / Location / None —
 * mounted over a stubbed `deviceManager.listAreas` and the real
 * `localStorage`.
 *
 * What only a mount can say: the control is on the DEVICE picker and not on
 * the node picker; the areas are read only once the list is open; switching
 * modes regroups; the choice persists; a retired stored `zone` is the default;
 * and an area read that FAILED groups by location and says so — never "No
 * area" from a read that did not answer (D315).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PickerDevice } from '../device-picker-model'

/** What the stubbed hub answers `listAreas` with. */
const areasAnswer = vi.fn<() => Promise<unknown>>()
/** What the stubbed hub answers the slim fleet read with (area per device). */
const fleetAnswer = vi.fn<() => Promise<unknown>>()

vi.mock('../../../contexts/system-context.js', () => ({
  useSystem: () => ({
    trpcClient: {
      deviceManager: {
        listAreas: { query: () => areasAnswer() },
        listAll: { query: () => fleetAnswer() },
      },
    },
  }),
}))

import { DevicePicker } from '../DevicePicker'
import { DEVICE_PICKER_GROUP_STORAGE_KEY } from '../device-picker-grouping'

const HOUSE: readonly PickerDevice[] = [
  { id: 1, name: 'Forno', type: 'camera', location: 'Cucina', areaId: 'cucina' },
  { id: 2, name: 'Luce sala', type: 'camera', location: 'Sala', areaId: 'sala' },
  { id: 4, name: 'Porta garage', type: 'camera', location: 'Garage', areaId: 'garage' },
  { id: 5, name: 'Giardino', type: 'camera', location: null, areaId: null },
]

const AREAS = [
  { id: 'casa', name: 'Casa', parentId: null, icon: null, description: null, order: null },
  {
    id: 'terra',
    name: 'Piano terra',
    parentId: 'casa',
    icon: null,
    description: null,
    order: null,
  },
  { id: 'cucina', name: 'Cucina', parentId: 'terra', icon: null, description: null, order: null },
  { id: 'sala', name: 'Sala', parentId: 'terra', icon: null, description: null, order: null },
  { id: 'garage', name: 'Garage', parentId: null, icon: null, description: null, order: null },
]

function withQueries(ui: ReactElement): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>
}

function mountDevices(): void {
  render(
    withQueries(
      <DevicePicker
        devices={HOUSE}
        listState="answered"
        value={[]}
        onChange={vi.fn()}
        noun="device"
      />,
    ),
  )
}

async function openPanel(): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /add devices|edit/i }))
  })
  return screen.getByTestId('device-picker-panel')
}

function headers(panel: HTMLElement): readonly string[] {
  return within(panel)
    .queryAllByTestId('device-picker-group')
    .map((header) => header.textContent ?? '')
}

async function pick(panel: HTMLElement, mode: 'Area' | 'Location' | 'None'): Promise<void> {
  await act(async () => {
    fireEvent.click(within(panel).getByRole('radio', { name: mode }))
  })
}

beforeEach(() => {
  localStorage.clear()
  areasAnswer.mockReset()
  fleetAnswer.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('DevicePicker — Group by', () => {
  it('reads the areas only once open, and groups by AREA by default', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    mountDevices()
    expect(areasAnswer).not.toHaveBeenCalled()
    const panel = await openPanel()
    expect(within(panel).getByRole('radiogroup', { name: 'Group by' })).toBeTruthy()
    await within(panel).findByText('Piano terra')
    expect(areasAnswer).toHaveBeenCalledTimes(1)
    const shown = headers(panel)
    expect(shown).toHaveLength(6)
    expect(shown[0]).toContain('Casa')
    expect(shown[0]).toContain('(0/2)')
    expect(shown[2]).toContain('Cucina')
    expect(shown[2]).toContain('Casa › Piano terra')
    expect(shown[4]).toContain('Garage')
    expect(shown[5]).toContain('No area')
  })

  it('"All" on the group Casa selects every device below it', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    const onChange = vi.fn<(next: number[]) => void>()
    render(
      withQueries(
        <DevicePicker
          devices={HOUSE}
          listState="answered"
          value={[]}
          onChange={onChange}
          noun="device"
        />,
      ),
    )
    const panel = await openPanel()
    await within(panel).findByText('Piano terra')
    const casa = within(panel).getAllByTestId('device-picker-group')[0]!
    fireEvent.click(within(casa).getByRole('button', { name: 'All' }))
    expect(onChange).toHaveBeenLastCalledWith([1, 2])
  })

  it('Location regroups by room; None is one list with no headers', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    mountDevices()
    const panel = await openPanel()
    await within(panel).findByText('Piano terra')
    await pick(panel, 'Location')
    const rooms = headers(panel)
    expect(rooms).toHaveLength(4)
    expect(rooms[0]).toContain('Cucina')
    expect(rooms[3]).toContain('No location')
    await pick(panel, 'None')
    expect(headers(panel)).toHaveLength(0)
    expect(within(panel).queryAllByTestId('device-picker-row')).toHaveLength(4)
  })

  it('the choice persists across a remount', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    mountDevices()
    await pick(await openPanel(), 'Location')
    expect(localStorage.getItem(DEVICE_PICKER_GROUP_STORAGE_KEY)).toBe('location')
    cleanup()
    mountDevices()
    const panel = await openPanel()
    expect(
      within(panel).getByRole('radio', { name: 'Location' }).getAttribute('aria-checked'),
    ).toBe('true')
    expect(headers(panel)[0]).toContain('Cucina')
  })

  it.each([
    'location',
    'none',
  ] as const)('opened in %s mode, areas are read for the Area filter but never group (D697)', async (mode) => {
    localStorage.setItem(DEVICE_PICKER_GROUP_STORAGE_KEY, mode)
    areasAnswer.mockResolvedValue(AREAS)
    mountDevices()
    const panel = await openPanel()
    await act(async () => {
      await Promise.resolve()
    })
    expect(within(panel).queryAllByTestId('device-picker-row')).toHaveLength(4)
    expect(areasAnswer).toHaveBeenCalledTimes(1)
    expect(
      within(panel)
        .queryAllByTestId('device-picker-group')
        .map((h) => h.textContent),
    ).not.toContainEqual(expect.stringContaining('Piano terra'))
  })

  it.each(['by-colour', 'zone'])('a stored %s is the default, Area', async (stored) => {
    localStorage.setItem(DEVICE_PICKER_GROUP_STORAGE_KEY, stored)
    areasAnswer.mockResolvedValue(AREAS)
    mountDevices()
    const panel = await openPanel()
    expect(within(panel).getByRole('radio', { name: 'Area' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(within(panel).queryByRole('radio', { name: 'Zone' })).toBeNull()
  })

  it('a FAILED area read groups by location and says so — never "No area"', async () => {
    areasAnswer.mockRejectedValue(new Error('NOT_FOUND'))
    mountDevices()
    const panel = await openPanel()
    expect(await within(panel).findByText('Areas unavailable — grouped by location')).toBeTruthy()
    expect(within(panel).queryByText(/No area/)).toBeNull()
    expect(headers(panel)[0]).toContain('Cucina')
  })

  it('a PENDING area read groups by location and says it is loading', async () => {
    areasAnswer.mockReturnValue(new Promise<never>(() => undefined))
    mountDevices()
    const panel = await openPanel()
    expect(within(panel).getByText('Loading areas — grouped by location for now')).toBeTruthy()
    expect(within(panel).queryByText(/No area/)).toBeNull()
  })
})

/** The same devices as a caller that never carries `areaId` lists them. */
const BARE: readonly PickerDevice[] = HOUSE.map(({ id, name, type, location }) => ({
  id,
  name,
  type,
  location,
}))

const FLEET = HOUSE.map((device) => ({ id: device.id, areaId: device.areaId }))

describe('DevicePicker — items without areaId (resolved from the fleet read)', () => {
  function mountBare(): void {
    render(
      withQueries(
        <DevicePicker
          devices={BARE}
          listState="answered"
          value={[]}
          onChange={vi.fn()}
          noun="device"
        />,
      ),
    )
  }

  it('groups by area once the device read answers — never "No area" before', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    let answer: (rows: unknown) => void = () => undefined
    fleetAnswer.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    mountBare()
    const panel = await openPanel()
    await within(panel).findByText('Loading areas — grouped by location for now')
    expect(within(panel).queryByText(/No area/)).toBeNull()
    await act(async () => {
      answer(FLEET)
      await Promise.resolve()
    })
    await within(panel).findByText('Piano terra')
    const shown = headers(panel)
    expect(shown[0]).toContain('Casa')
    expect(shown[2]).toContain('Cucina')
    expect(shown[5]).toContain('No area')
  })

  it('a caller-provided areaId wins over the fleet read', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    fleetAnswer.mockResolvedValue(FLEET.map((row) => ({ ...row, areaId: 'garage' })))
    render(
      withQueries(
        <DevicePicker
          devices={[{ ...BARE[0]!, areaId: 'cucina' }, BARE[1]!]}
          listState="answered"
          value={[]}
          onChange={vi.fn()}
          noun="device"
        />,
      ),
    )
    const panel = await openPanel()
    await within(panel).findByText('Piano terra')
    expect(headers(panel).some((header) => header.startsWith('Cucina'))).toBe(true)
  })

  it('a FAILED device read says so and groups by location, not "No area"', async () => {
    areasAnswer.mockResolvedValue(AREAS)
    fleetAnswer.mockRejectedValue(new Error('boom'))
    mountBare()
    const panel = await openPanel()
    expect(await within(panel).findByText('Areas unavailable — grouped by location')).toBeTruthy()
    expect(within(panel).queryByText(/No area/)).toBeNull()
  })
})

describe('DevicePicker<string> — no Group by', () => {
  it('the node picker has no "Group by" control and reads no areas', async () => {
    render(
      withQueries(
        <DevicePicker<string>
          noun="node"
          devices={[{ id: 'hub', name: 'Hub', type: 'hub', location: 'online' }]}
          listState="answered"
          value={[]}
          onChange={vi.fn()}
        />,
      ),
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /add nodes/i }))
    })
    expect(screen.queryByRole('radiogroup', { name: 'Group by' })).toBeNull()
    expect(areasAnswer).not.toHaveBeenCalled()
  })
})
