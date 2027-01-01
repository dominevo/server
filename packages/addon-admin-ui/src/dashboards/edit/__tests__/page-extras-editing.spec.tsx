/**
 * Editing what a page has beside its sections (planning#1697): its quick chips, its background and
 * the second value of a tile. Each hands its change over; nothing is stored before "Save".
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardChip } from '@dominevo/types/client'
import type { DeviceScopeListProps } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { type ReactElement, type ReactNode, useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { render } from '../../__fixtures__/in-host'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { lampOff, lockLocked, reading } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { ChipDialog } from '../chips/ChipDialog'
import { ChipsBox } from '../chips/ChipsBox'
import { NameDialog, type NamedLabel } from '../NameDialog'
import { type WidgetChange, WidgetSettings } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))
vi.mock('../../data/use-series', () => ({ useSeriesList: () => ({ data: [] }) }))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const library = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...library,
    useTrpcClient: () => ({
      deviceTiles: { listSections: { query: async () => NO_CONTAINERS } },
    }),
    DeviceScopeList: ({ devices, ...rest }: DeviceScopeListProps) => (
      <library.ScopeList
        noun="person"
        items={devices.map(({ id, name }) => ({ id, name }))}
        {...rest}
      />
    ),
    useDeviceManagerListAll: () => ({ status: 'success', data: [] }),
    DeviceValuePicker: (props: {
      clearable?: boolean
      onChange: (picked: { deviceId: number } | null) => void
    }) => (
      <>
        {[1, 2, 3].map((deviceId) => (
          <button key={deviceId} type="button" onClick={() => props.onChange({ deviceId })}>
            {`Pick ${deviceId}`}
          </button>
        ))}
        {props.clearable === true && (
          <button type="button" onClick={() => props.onChange(null)}>
            Clear
          </button>
        )}
      </>
    ),
  }
})

afterEach(cleanup)

const TILES: readonly DeviceTile[] = [
  lampOff(1, 'Sofa'),
  lockLocked(2),
  reading(3, 'temperature', 'Hall', '19.5°'),
]
const tiles: PageTiles = {
  tileOf: (deviceId) => {
    const tile = TILES.find(({ ref }) => ref.kind === 'device' && ref.deviceId === deviceId)
    return tile ? { status: 'ok', tile } : { status: 'gone' }
  },
  stale: false,
  connected: true,
  reload: () => undefined,
  replace: () => undefined,
  settle: () => undefined,
}
const Around = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <PageTilesContext.Provider value={tiles}>{children}</PageTilesContext.Provider>
    </MemoryRouter>
  </QueryClientProvider>
)
const draw = (node: ReactElement) => render(node, { wrapper: Around })

const later = { forecast: 'tomorrow' }
const CHIPS: readonly DashboardChip[] = [
  { id: 'chipchip001', source: 'device', devices: [1] },
  { ...later, id: 'chipchip002', source: 'weather', devices: [] },
  { id: 'chipchip003', source: 'device', devices: [9] },
]
const edited = (id: string): HTMLElement => screen.getByTestId(`edited-chip-${id}`)

describe('the quick chips in the editor', () => {
  it('says how many there are, and draws one it does not know and one whose device is gone', () => {
    draw(<ChipsBox chips={CHIPS} onChange={vi.fn()} onOpen={vi.fn()} />)
    expect(screen.getByText('3 of 20')).toBeTruthy()
    expect(edited('chipchip001').textContent).toContain('Sofa')
    expect(edited('chipchip002').textContent).toContain('Unknown chip')
    expect(edited('chipchip003').textContent).toContain('Missing device')
  })

  it('moves the chosen one with the arrow keys, whole', () => {
    const onChange = vi.fn<(chips: readonly DashboardChip[]) => void>()
    draw(<ChipsBox chips={CHIPS} onChange={onChange} onOpen={vi.fn()} />)
    fireEvent.click(edited('chipchip002'))
    fireEvent.keyDown(edited('chipchip002'), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledWith([CHIPS[1], CHIPS[0], CHIPS[2]])
  })

  it('keeps the keyboard on one moved with the arrows, and says where it is now', () => {
    function Held(): ReactNode {
      const [chips, set] = useState(CHIPS)
      return <ChipsBox chips={chips} onChange={set} onOpen={vi.fn()} />
    }
    draw(<Held />)
    const ids = (): string =>
      [...document.querySelectorAll('[data-testid^="edited-chip-"]')]
        .map((one) => one.getAttribute('data-testid')?.slice(-1))
        .join('')
    edited('chipchip001').focus()
    // Not prevented, the key scrolls the line under the chip.
    expect(fireEvent.keyDown(edited('chipchip001'), { key: 'ArrowRight' })).toBe(false)
    expect(ids()).toBe('213')
    expect(document.activeElement).toBe(edited('chipchip001'))
    expect(screen.getByRole('status').textContent).toBe('Sofa: place 2 of 3')
    fireEvent.keyDown(edited('chipchip001'), { key: 'ArrowRight' })
    expect(ids()).toBe('231')
    expect(document.activeElement).toBe(edited('chipchip001'))
    expect(screen.getByRole('status').textContent).toBe('Sofa: place 3 of 3')
    // At the end it stays, and says so again to nobody.
    expect(fireEvent.keyDown(edited('chipchip001'), { key: 'ArrowRight' })).toBe(false)
    expect(ids()).toBe('231')
    expect(fireEvent.keyDown(edited('chipchip001'), { key: 'Tab' })).toBe(true)
  })

  it('offers no settings of one it does not know, and still deletes it', () => {
    const onChange = vi.fn<(chips: readonly DashboardChip[]) => void>()
    const onOpen = vi.fn()
    draw(<ChipsBox chips={CHIPS} onChange={onChange} onOpen={onOpen} />)
    fireEvent.click(edited('chipchip002'))
    expect(screen.queryByRole('button', { name: /Settings/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Delete/ }))
    expect(onChange).toHaveBeenCalledWith([CHIPS[0], CHIPS[2]])
    fireEvent.click(edited('chipchip001'))
    fireEvent.click(screen.getByRole('button', { name: /Settings/ }))
    expect(onOpen).toHaveBeenCalledWith('chipchip001')
  })

  it('adds none once a page is full', () => {
    const full = Array.from({ length: 20 }, (_, n) => ({
      id: `chipchip${String(n).padStart(3, '0')}`,
      source: 'device',
      devices: [1],
    }))
    draw(<ChipsBox chips={full} onChange={vi.fn()} onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Add a quick chip' })).toHaveProperty(
      'disabled',
      true,
    )
    fireEvent.click(edited('chipchip000'))
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull()
  })
})

describe('the dialog of a chip', () => {
  const open = (start: DashboardChip | null, onDone = vi.fn<(chip: DashboardChip) => void>()) => {
    draw(
      <ChipDialog
        callerId="alice"
        id={start?.id ?? 'chipnew0001'}
        start={start}
        onDevice={vi.fn()}
        onDone={onDone}
        onClose={vi.fn()}
      />,
    )
    return onDone
  }

  it('adds nothing before a device is chosen, then draws it and hands it over', () => {
    const onDone = open(null)
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Pick 1' }))
    expect(screen.getByTestId('chip-preview').textContent).toContain('Sofa')
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onDone).toHaveBeenCalledWith({
      id: 'chipnew0001',
      source: 'device',
      devices: [1],
      tap: 'action',
    })
  })

  it('opens the details of a lock unless the person chooses, and offers no choice for a sensor', () => {
    const onDone = open(null)
    fireEvent.click(screen.getByRole('button', { name: 'Pick 2' }))
    expect(screen.getByRole('radio', { name: 'Opens details' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pick 1' }))
    expect(
      screen.getByRole('radio', { name: 'Runs its action' }).getAttribute('aria-checked'),
    ).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Pick 3' }))
    expect(screen.queryByRole('radio', { name: 'Runs its action' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pick 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onDone).toHaveBeenLastCalledWith({ id: 'chipnew0001', source: 'device', devices: [2] })
    fireEvent.click(screen.getByRole('radio', { name: 'Runs its action' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pick 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pick 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onDone).toHaveBeenLastCalledWith({
      id: 'chipnew0001',
      source: 'device',
      devices: [2],
      tap: 'action',
    })
    // What was chosen for a device that runs is not kept for one that runs nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Pick 3' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onDone).toHaveBeenLastCalledWith({ id: 'chipnew0001', source: 'device', devices: [3] })
  })

  it('stores the battery, the hidden name and the details when those are chosen', () => {
    const onDone = open({ id: 'chipchip001', source: 'device', devices: [1], tap: 'action' })
    fireEvent.click(screen.getByRole('radio', { name: 'Battery' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Show name' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Opens details' }))
    expect(within(screen.getByTestId('chip-preview')).queryByText('Sofa')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith({
      id: 'chipchip001',
      source: 'device',
      devices: [1],
      show: 'battery',
      name: 'hidden',
    })
  })
})

describe('the background of a page', () => {
  const open = (start: NamedLabel) => {
    const onDone = vi.fn<(label: NamedLabel) => void>()
    draw(
      <NameDialog
        heading="Rename page"
        start={start}
        nameNeeded
        doneLabel="Done"
        onDone={onDone}
        onClose={vi.fn()}
      />,
    )
    return onDone
  }

  it('is chosen among the six and none, with the name of the page', () => {
    const onDone = open({ title: 'Home', icon: null, background: null })
    expect(screen.getAllByRole('radio')).toHaveLength(7)
    fireEvent.click(screen.getByRole('radio', { name: 'Dusk' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith({ title: 'Home', icon: null, background: 'dusk' })
  })

  it('is not asked of what has none', () => {
    const onDone = open({ title: 'Home', icon: null })
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith({ title: 'Home', icon: null })
  })
})

describe('the second value of a tile', () => {
  const settle = (stored: object, press: readonly string[]): WidgetChange | undefined => {
    const onDone = vi.fn<(change: WidgetChange) => void>()
    draw(
      <WidgetSettings
        widget={{ ...widget('tilelamp', 'device-tile', [1]), ...stored }}
        name="Sofa"
        ownName="Sofa"
        pages={[]}
        size={{ w: 1, h: 1 }}
        columns={12}
        editing={{ callerId: 'alice', dashboardId: 'dash1', isAdmin: true, breakpoint: 'desktop' }}
        onDone={onDone}
        onClose={() => undefined}
      />,
    )
    const field = screen.getByText('Second value').closest('div')?.parentElement
    if (!field) throw new Error('no field of the second value')
    for (const name of press) fireEvent.click(within(field).getByRole('button', { name }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    return onDone.mock.calls[0]?.[0]
  }

  it('is not named by a change nobody made of it', () => {
    const change = settle({ second: { device: 2 } }, [])
    expect(change && 'second' in change).toBe(false)
  })

  it('is set to the device that was picked, and taken off', () => {
    expect(settle({}, ['Pick 2'])?.second).toEqual({ device: 2 })
    cleanup()
    expect(settle({ second: { device: 2 } }, ['Clear'])?.second).toBeNull()
  })
})
