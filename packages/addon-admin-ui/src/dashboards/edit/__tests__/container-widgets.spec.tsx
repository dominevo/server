/** A widget of a container: on its main child, under the name of the container. */
import type { DeviceTile, TileSections } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from '../../view/__tests__/view-host'

const hub = vi.hoisted(() => ({
  getTiles: vi.fn(),
  listSections: vi.fn(),
  picked: { deviceId: 0 },
}))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getTiles: { query: hub.getTiles },
      listSections: { query: hub.listSections },
    },
  }),
  useLiveEvent: () => undefined,
  useDeviceManagerListAll: () => ({ data: [] }),
  useDeviceManagerListAreas: () => ({ isError: false, data: [] }),
  DeviceValuePicker: (props: {
    readonly value: { readonly deviceId: number } | null
    readonly onChange: (picked: { deviceId: number }) => void
  }) => (
    <button type="button" onClick={() => props.onChange({ ...hub.picked })}>
      {`Picker on ${props.value?.deviceId ?? 'nothing'}`}
    </button>
  ),
}))

/** 124 is a container whose main child is 125; 130 is one that has none. */
const HOUSE: TileSections = {
  cameras: [],
  devices: [101, 124, 130],
  locations: [{ id: 'study', name: 'Study', icon: 'lamp-desk', deviceIds: [101, 124, 130] }],
  containers: [
    { id: 124, primaryChildId: 125, childIds: [125, 126] },
    { id: 130, primaryChildId: null, childIds: [131] },
  ],
}
const NAMES: ReadonlyMap<number, string> = new Map([
  [101, 'Lamp'],
  [124, 'Appliance'],
  [125, 'Cooling'],
  [126, 'Beep'],
  [130, 'Box'],
])

/** As the hub answers: a container is drawn as its main child, under its own name. */
function answerOf(deviceId: number, sections: TileSections): DeviceTile {
  const own = lampOn(deviceId, NAMES.get(deviceId))
  const main = sections.containers.find(({ id }) => id === deviceId)?.primaryChildId
  return main == null
    ? own
    : { ...own, authority: main, ref: { kind: 'device', deviceId: main }, choiceFrom: deviceId }
}
let house = HOUSE

const homeWith = (...widgets: DashboardWidget[]): DashboardContent => ({
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [{ id: 'kitchen1', title: 'Kitchen', widgets }],
      layouts: {
        desktop: {
          sections: [
            pos('kitchen1', 0, 0, 12, ...widgets.map(({ id }, i) => at(id, i * 3, 0, 3, 1))),
          ],
        },
      },
    },
  ],
})

async function openWith(path: string, ...widgets: DashboardWidget[]): Promise<DashboardsPort> {
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  const made = await port.create(homeWith(...widgets))
  if (made.status !== 'saved') throw new Error(made.code)
  openAt(path, port)
  return port
}
const VIEW = '/dashboard/dash1'
const EDITOR = '/dashboard/dash1?edit'
const LAMP = widget('tile0101', 'device-tile', [101])

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name }))
}
async function pick(deviceId: number, name: string | RegExp = /^Picker on/): Promise<void> {
  hub.picked = { deviceId }
  await press(name)
}
/** The widgets the hub was given by "Save". */
async function saved(port: DashboardsPort): Promise<readonly DashboardWidget[]> {
  await press('Save')
  await screen.findByRole('button', { name: 'Edit the dashboard' })
  const read = await port.get('dash1')
  if (read.status !== 'ok') throw new Error(read.status)
  return read.dashboard.content.pages.flatMap(({ sections }) =>
    sections.flatMap(({ widgets }) => widgets),
  )
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  house = HOUSE
  hub.listSections.mockReset().mockImplementation(async () => house)
  hub.getTiles.mockReset().mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) => answerOf(id, house)),
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the name of a widget on the main child of a container', () => {
  it('is that of the container, also for a widget saved before', async () => {
    await openWith(VIEW, widget('tile0125', 'device-tile', [125]))
    expect(await screen.findByText('Appliance')).toBeTruthy()
    expect(screen.queryByText('Cooling')).toBeNull()
  })

  it('is the one the person typed, when there is one', async () => {
    await openWith(VIEW, widget('tile0125', 'device-tile', [125], { title: 'My cool air' }), LAMP)
    expect(await screen.findByText('My cool air')).toBeTruthy()
    await screen.findByText('Lamp')
    expect(screen.queryByText('Appliance')).toBeNull()
  })

  it('stays that of the device for another child, and for a container without a main child', async () => {
    await openWith(
      VIEW,
      widget('tile0126', 'device-tile', [126]),
      widget('tile0130', 'device-tile', [130]),
    )
    expect(await screen.findByText('Beep')).toBeTruthy()
    expect(await screen.findByText('Box')).toBeTruthy()
    expect(screen.queryByText('Appliance')).toBeNull()
  })

  it('stays that of the device while the hub does not say what is over it', async () => {
    hub.listSections.mockRejectedValue(new Error('no answer'))
    await openWith(VIEW, widget('tile0125', 'device-tile', [125]))
    expect(await screen.findByText('Cooling')).toBeTruthy()
  })

  it('is not that of a container drawn as another child by now', async () => {
    await openWith(VIEW, widget('tile0125', 'device-tile', [125]))
    hub.getTiles.mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
      unchanged: false,
      revision: 'r2',
      tiles: deviceIds.map((id) =>
        answerOf(id, {
          ...HOUSE,
          containers: [{ id: 124, primaryChildId: 126, childIds: [125, 126] }],
        }),
      ),
    }))
    expect(await screen.findByText('Cooling')).toBeTruthy()
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(screen.queryByText('Appliance')).toBeNull()
  })

  it('is that of the container in a section made from a room', async () => {
    const port = await openWith(EDITOR, LAMP)
    await press(/Create from a room/)
    await press(/Study/)
    expect(await screen.findByRole('group', { name: 'Appliance' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Cooling' })).toBeNull()
    const made = (await saved(port)).slice(1)
    expect(made.map(({ devices }) => devices)).toEqual([[101], [125], [130]])
    // Not a name somebody typed: it follows the container.
    expect(made.every(({ config }) => !('title' in config))).toBe(true)
  })
})

describe('a container chosen in the picker of one device', () => {
  const addDevice = (): Promise<void> => press(/Lights, climate, locks, sensors/)

  it('puts its main child on the page, and the picker and the preview show the container', async () => {
    const port = await openWith(EDITOR, LAMP)
    await addDevice()
    await pick(124)
    const dialog = await screen.findByRole('dialog', { name: 'Appliance' })
    expect(within(dialog).getByRole('button', { name: 'Picker on 124' })).toBeTruthy()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Add' })).toHaveProperty('disabled', false),
    )
    const preview = within(dialog).getByRole('region')
    expect(within(preview).getByText('Appliance')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('group', { name: 'Appliance' })).toBeTruthy()
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[101], [125]])
  })

  it('is the container itself when it has no main child', async () => {
    const port = await openWith(EDITOR, LAMP)
    await addDevice()
    await pick(130)
    const dialog = await screen.findByRole('dialog', { name: 'Box' })
    const add = within(dialog).getByRole('button', { name: 'Add' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[101], [130]])
  })

  it('takes the main child the hub names now, not when the page was opened', async () => {
    const port = await openWith(EDITOR, LAMP)
    await addDevice()
    house = {
      ...HOUSE,
      containers: [{ id: 124, primaryChildId: 126, childIds: [125, 126] }],
    }
    await pick(124)
    const dialog = await screen.findByRole('dialog', { name: 'Appliance' })
    const add = within(dialog).getByRole('button', { name: 'Add' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[101], [126]])
  })

  it('is kept as it was chosen while the hub cannot say: it draws the same', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    hub.listSections.mockRejectedValue(new Error('no answer'))
    const port = await openWith(EDITOR, LAMP)
    await addDevice()
    await pick(124)
    const dialog = await screen.findByRole('dialog', { name: 'Appliance' })
    const add = within(dialog).getByRole('button', { name: 'Add' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[101], [124]])
    expect(said).toHaveBeenCalled()
  })

  it('is stored by a "Done" pressed at once, never the device before it', async () => {
    const port = await openWith(EDITOR, LAMP)
    fireEvent.click(await screen.findByRole('group', { name: 'Lamp' }))
    await press('Settings of Lamp')
    const picker = await screen.findByRole('button', { name: 'Picker on 101' })
    hub.listSections.mockReturnValue(new Promise(() => undefined))
    hub.picked = { deviceId: 124 }
    fireEvent.click(picker)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[125]])
  })

  it('is taken the same way in the settings of a widget', async () => {
    const port = await openWith(EDITOR, LAMP)
    fireEvent.click(await screen.findByRole('group', { name: 'Lamp' }))
    await press('Settings of Lamp')
    await pick(124, 'Picker on 101')
    expect(await screen.findByRole('button', { name: 'Picker on 124' })).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', false),
    )
    await press('Done')
    expect((await saved(port)).map(({ devices }) => devices)).toEqual([[125]])
  })
})
