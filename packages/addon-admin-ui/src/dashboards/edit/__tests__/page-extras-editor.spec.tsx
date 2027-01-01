/**
 * The quick chips, the background and the second value in the whole editor (planning#1697): each
 * change is of the draft, "Save" sends them once, and leaving without it leaves what was stored.
 */
import type { TileSections } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn, reading } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from '../../view/__tests__/view-host'

const hub = vi.hoisted(() => ({ getTiles: vi.fn(), listSections: vi.fn() }))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getTiles: { query: hub.getTiles },
      listSections: { query: hub.listSections },
      resolveWidgets: { query: vi.fn() },
      readValues: { query: () => new Promise(() => undefined) },
    },
  }),
  useLiveEvent: () => undefined,
  useDeviceManagerListAll: () => ({ data: [] }),
  useDeviceManagerListAreas: () => ({ isError: false, data: [] }),
  DeviceValuePicker: (props: {
    clearable?: boolean
    onChange: (picked: { deviceId: number } | null) => void
  }) => (
    <>
      <button type="button" onClick={() => props.onChange({ deviceId: 103 })}>
        Pick 103
      </button>
      {props.clearable === true && (
        <button type="button" onClick={() => props.onChange(null)}>
          Clear
        </button>
      )}
    </>
  ),
}))

/** A chip and a background of a version after this one. */
const LATER_CHIP = { id: 'chiplater01', source: 'forecast', devices: [], place: 'here' }
const LAMP_CHIP = { id: 'chipchip001', source: 'device', devices: [101], tap: 'action' }
const HOME: DashboardContent = {
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      background: 'aurora-of-a-newer-hub',
      chips: [LAMP_CHIP, LATER_CHIP],
      sections: [
        {
          id: 'kitchen1',
          title: 'Kitchen',
          widgets: [{ ...widget('tile0101', 'device-tile', [101]), second: { device: 102 } }],
        },
      ],
      layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 6, at('tile0101', 0, 0, 1, 1))] } },
    },
  ],
}
const ROOMS: TileSections = { cameras: [], devices: [101, 102, 103], locations: [], containers: [] }

interface Opened {
  readonly update: ReturnType<typeof vi.fn<DashboardsPort['update']>>
}

async function openEditor(): Promise<Opened> {
  const hubPort = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  const made = await hubPort.create(HOME)
  if (made.status !== 'saved') throw new Error(made.code)
  const update = vi.fn<DashboardsPort['update']>(hubPort.update)
  openAt('/dashboard/dash1?edit', { ...hubPort, update })
  await screen.findByRole('button', { name: 'Save' })
  return { update }
}

const press = (name: string | RegExp): boolean =>
  fireEvent.click(screen.getByRole('button', { name }))
const inDialog = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))
}
const address = (): string | null => screen.getByTestId('address').textContent
const edited = (id: string): Promise<HTMLElement> => screen.findByTestId(`edited-chip-${id}`)
const editedIds = (): readonly string[] =>
  [...document.querySelectorAll('[data-testid^="edited-chip-"]')].map(
    (one) => one.getAttribute('data-testid')?.replace('edited-chip-', '') ?? '',
  )
async function save(update: Opened['update']): Promise<DashboardContent['pages'][number]> {
  press('Save')
  await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
  expect(update).toHaveBeenCalledOnce()
  const page = update.mock.lastCall?.[0].content.pages[0]
  if (!page) throw new Error('no page was sent')
  return page
}
async function openPageName(): Promise<void> {
  press('Page Home: actions')
  fireEvent.click(await screen.findByRole('button', { name: 'Name, icon and background' }))
  await screen.findByRole('dialog')
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  hub.listSections.mockReset().mockResolvedValue(ROOMS)
  hub.getTiles.mockReset().mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) =>
      id === 102 ? reading(id, 'power', 'Meter', '84 W') : lampOn(id, id === 101 ? 'Lamp' : 'Desk'),
    ),
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the quick chips of a page in the editor', () => {
  it('adds one at the end and replaces one in its place, and sends them with "Save"', async () => {
    const { update } = await openEditor()
    await edited(LAMP_CHIP.id)
    press('Add a quick chip')
    await inDialog('Pick 103')
    await inDialog('Add')
    await waitFor(() => expect(editedIds()).toHaveLength(3))
    fireEvent.click(await edited(LAMP_CHIP.id))
    press(/Settings/)
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('switch', { name: 'Show name' }),
    )
    await inDialog('Done')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(update).not.toHaveBeenCalled()
    const { chips } = await save(update)
    const added = chips?.[2]
    expect(chips).toEqual([
      { ...LAMP_CHIP, name: 'hidden' },
      LATER_CHIP,
      { id: added?.id, source: 'device', devices: [103], tap: 'action' },
    ])
    expect(added?.id).not.toBe(LAMP_CHIP.id)
  })
})

describe('the background of a page in the editor', () => {
  it('stays one this version does not know when only the name is changed', async () => {
    const { update } = await openEditor()
    await openPageName()
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), {
      target: { value: 'Ground floor' },
    })
    await inDialog('Done')
    const page = await save(update)
    expect(page.title).toBe('Ground floor')
    expect(page.background).toBe('aurora-of-a-newer-hub')
  })

  it('is the one that was chosen in its place', async () => {
    const { update } = await openEditor()
    await openPageName()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Dusk' }))
    await inDialog('Done')
    expect((await save(update)).background).toBe('dusk')
  })
})

describe('leaving without "Save"', () => {
  it('leaves the chips, the background and the second value as they were stored', async () => {
    const { update } = await openEditor()
    fireEvent.click(await edited(LAMP_CHIP.id))
    press(/Delete/)
    await waitFor(() => expect(editedIds()).toEqual([LATER_CHIP.id]))
    await openPageName()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Dusk' }))
    await inDialog('Done')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(await screen.findByRole('group', { name: 'Lamp' }))
    press('Settings of Lamp')
    await inDialog('Clear')
    await inDialog('Done')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    press('Cancel')
    await inDialog('Leave')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    expect(update).not.toHaveBeenCalled()
    // The page as it is stored: its chip, no tint of this version, the reading of the meter.
    expect(await screen.findByTestId(`chip-${LAMP_CHIP.id}`)).toBeTruthy()
    expect(screen.queryByTestId('page-background')).toBeNull()
    expect((await screen.findByTestId('reading-line')).textContent).toContain('84 W')
    // And the draft of the next edit starts from it.
    press('Edit the dashboard')
    await waitFor(() => expect(editedIds()).toEqual([LAMP_CHIP.id, LATER_CHIP.id]))
  })
})
