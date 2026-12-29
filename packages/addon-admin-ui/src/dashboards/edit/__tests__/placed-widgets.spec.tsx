/**
 * The widgets of a device from before it had styles (planning#1695). The catalogue offers them no more;
 * the ones on a page are drawn, set and saved as ever, and nothing about them is rewritten.
 */
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from '../../view/__tests__/view-host'
import { CORE_WIDGETS } from '../../widgets/registry'

const never = vi.hoisted(() => () => new Promise<never>(() => undefined))
const hub = vi.hoisted(() => ({ getTiles: vi.fn() }))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  // What they read of their devices has specs of its own: here it never answers.
  useTrpcClient: () => ({
    deviceTiles: { getTiles: { query: hub.getTiles } },
    deviceHistory: { listSeries: { query: never }, query: { query: never } },
    battery: { getStatus: { query: never } },
    mediaPlayer: { getStatus: { query: never } },
  }),
  useLiveEvent: () => undefined,
  useConnectedCard: () => ({ status: 'ok', kind: 'light' }),
  ConnectedDeviceCard: () => <p>The large card</p>,
  DeviceValuePicker: () => null,
}))

/** Each with a size that was offered then and is of no style now, and with settings of its own. */
const OLD: readonly (readonly [DashboardWidget, w: number, h: number])[] = [
  [widget('old00001', 'sensor-chart', [1], { title: 'Chart', series: 'cap:some.thing' }), 6, 1],
  [widget('old00002', 'sensor-chart', [2], { title: 'Large reading' }), 3, 2],
  [widget('old00003', 'battery', [3], { title: 'Charge' }), 4, 2],
  [widget('old00004', 'scene-button', [4], { title: 'Evening' }), 3, 1],
  [widget('old00005', 'media-player', [5], { title: 'Radio', later: { is: 'kept' } }), 4, 3],
  [widget('old00006', 'device-card', [6], { title: 'Whole' }), 6, 4],
  // A large control: the size alone made it one.
  [widget('old00007', 'device-tile', [7], { title: 'Dimmer' }), 3, 3],
]
const NOTE = widget('note0001', 'note', [], { text: 'Before' })

const HOME: DashboardContent = {
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [{ id: 'kitchen1', title: 'Kitchen', widgets: [...OLD.map(([one]) => one), NOTE] }],
      layouts: {
        desktop: {
          sections: [
            pos(
              'kitchen1',
              0,
              0,
              6,
              ...OLD.map(([{ id }, w, h], row) => at(id, 0, row * 5, w, h)),
              at(NOTE.id, 0, 40, 4, 1),
            ),
          ],
        },
      },
    },
  ],
}

async function open() {
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  const made = await port.create(HOME)
  if (made.status !== 'saved') throw new Error(made.code)
  const update = vi.fn<DashboardsPort['update']>(port.update)
  openAt('/dashboard/dash1?edit', { ...port, update })
  await screen.findByRole('button', { name: 'Save' })
  await screen.findByRole('group', { name: 'Charge' })
  return { port, update }
}
const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  hub.getTiles.mockReset().mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) => lampOn(id, `Device ${id}`)),
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('are drawn, and nothing is written because they were read', async () => {
  const { update, port } = await open()
  for (const [one] of OLD)
    expect(screen.getByRole('group', { name: String(one.config['title']) })).toBeTruthy()
  expect(screen.getByText('The large card')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  expect(update).not.toHaveBeenCalled()
  const read = await port.get('dash1')
  expect(read.status === 'ok' && read.dashboard.content).toEqual(HOME)
})

it('are saved word for word with a change of something else', async () => {
  const { update } = await open()
  fireEvent.click(screen.getByRole('group', { name: 'Note' }))
  press('Delete Note')
  press('Save')
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  const [page] = update.mock.lastCall?.[0].content.pages ?? []
  expect(page?.sections[0]?.widgets).toEqual(OLD.map(([one]) => one))
  const placed = page?.layouts.desktop?.sections[0]?.widgets ?? []
  for (const [{ id }, w, h] of OLD)
    expect(placed.find((item) => item.id === id)).toMatchObject({ w, h })
})

it.each(
  OLD.map(([one]) => [String(one.config['title'])]),
)('"Done" in the settings of %s changes nothing', async (name) => {
  await open()
  fireEvent.click(screen.getByRole('group', { name }))
  press(`Settings of ${name}`)
  fireEvent.click(await screen.findByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
})

it('have a component each, as before', () => {
  for (const [{ widgetId }] of OLD) expect(Object.keys(CORE_WIDGETS)).toContain(widgetId)
})
