/**
 * What a person who is not an administrator sees of a device. The hub's client of these specs knows
 * only the methods such a person may call: any other one fails the spec that reached it.
 */
import type { DeviceDetail, DeviceTile, TileSections } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from '../../__fixtures__/in-host'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import {
  alarmDetail,
  detailOf,
  garageDetail,
  lampDetail,
  lampViewOnly,
  lockDetail,
  offlineDetail,
  sirenDetail,
  updateDetail,
} from '../../__fixtures__/details'
import { camera, tile } from '../../__fixtures__/tiles'
import { DeviceDetailView, type DeviceDetailViewProps } from '../DeviceDetailView'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const hub = vi.hoisted(() => {
  const allowed = {
    'deviceTiles.getTiles.query': vi.fn(),
    'deviceTiles.listSections.query': vi.fn(),
    'deviceTiles.getDetail.query': vi.fn(),
    'deviceTiles.run.mutate': vi.fn(),
    'deviceTiles.runControl.mutate': vi.fn(),
    'deviceHistory.listSeries.query': vi.fn(),
    'deviceHistory.query.query': vi.fn(),
  }
  const refused: string[] = []
  const at = (path: readonly string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, part) => (typeof part === 'string' ? at([...path, part]) : undefined),
      apply: (_target, _self, args: readonly unknown[]) => {
        const name = path.join('.')
        const known = Object.entries(allowed).find(([method]) => method === name)
        if (known) return known[1](...args)
        refused.push(name)
        throw new Error(`administrators only: ${name}`)
      },
    })
  return { ...allowed, refused, client: at([]) }
})
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../widgets/CameraLive', () => ({ CameraLive: () => <p>live view</p> }))
vi.mock('../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const getTiles = hub['deviceTiles.getTiles.query']
const listSections = hub['deviceTiles.listSections.query']
const getDetail = hub['deviceTiles.getDetail.query']
const run = hub['deviceTiles.run.mutate']
const runControl = hub['deviceTiles.runControl.mutate']
const listSeries = hub['deviceHistory.listSeries.query']
const readSeries = hub['deviceHistory.query.query']

const tiles = (one: DeviceTile | null) => ({ unchanged: false, tiles: [one], revision: 't1' })
const houseOf = (containers: TileSections['containers']): TileSections => ({
  cameras: [],
  devices: [],
  locations: [],
  containers,
})
const answer = (detail: DeviceDetail | null) => ({ unchanged: false, detail, revision: 'r1' })

function draw(over: Partial<DeviceDetailViewProps> = {}) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <DeviceDetailView callerId="u-one" deviceId={101} {...over} />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const sent = (): readonly unknown[] => runControl.mock.calls.map(([input]) => input)
const button = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('button', { name })

beforeEach(() => {
  hub.refused.length = 0
  for (const method of [getTiles, getDetail, run, runControl, listSeries, readSeries])
    method.mockReset()
  listSections.mockReset().mockResolvedValue(houseOf([]))
  run.mockResolvedValue({ status: 'ok', tile: null, pending: false })
  runControl.mockResolvedValue({ status: 'ok', tile: null, pending: false })
  getTiles.mockResolvedValue(tiles(tile(101, {})))
  getDetail.mockResolvedValue(answer(lampDetail(101)))
})
afterEach(() => {
  cleanup()
  expect(hub.refused).toEqual([])
})

it('shows the state, the readings and the controls, and sends what is pressed', async () => {
  draw()
  fireEvent.click(await button('Turn off'))
  await waitFor(() => expect(run).toHaveBeenCalledOnce())
  expect(run.mock.calls[0]?.[0]).toMatchObject({ deviceId: 101, action: 'turnOff' })
  expect(screen.getByText('On · 60%')).toBeTruthy()
  expect(screen.getByText('Good signal')).toBeTruthy()
  expect(screen.getByText('0.4 kWh')).toBeTruthy()

  const bar = screen.getByRole('slider', { name: 'Brightness' })
  await waitFor(() => expect(bar.getAttribute('aria-disabled')).toBeNull())
  fireEvent.keyDown(bar, { key: 'End' })
  fireEvent.keyUp(bar, { key: 'End' })
  await waitFor(() => expect(sent()).toHaveLength(1))
  const toggle = screen.getByRole('switch', { name: 'Follows the day' })
  await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false))
  fireEvent.click(toggle)
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()).toMatchObject([
    { deviceId: 101, controlId: 'light.brightness', value: 100 },
    { deviceId: 101, controlId: 'light.adaptive', value: 'on' },
  ])
})

it('offers nothing to press to who may only look', async () => {
  getDetail.mockResolvedValue(answer(lampViewOnly(101)))
  draw()
  expect(await screen.findByText('Lamp')).toBeTruthy()
  expect(screen.getByText('0.4 kWh')).toBeTruthy()
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.getAllByRole('button').map((one) => one.textContent)).toEqual(['Last 24 hours'])
})

it('names the main child of a container as the container, in what it asks too', async () => {
  listSections.mockResolvedValue(houseOf([{ id: 100, primaryChildId: 101, childIds: [101] }]))
  getTiles.mockImplementation(async ({ deviceIds }: { readonly deviceIds: readonly number[] }) => ({
    unchanged: false,
    revision: 't1',
    tiles: deviceIds.map((id) =>
      tile(101, {
        name: id === 100 ? 'Front door' : 'Bolt',
        ...(id === 100 && { choiceFrom: 100 }),
      }),
    ),
  }))
  const lock = lockDetail(101)
  getDetail.mockResolvedValue(answer({ ...lock, tile: { ...lock.tile, name: 'Bolt' } }))
  draw()
  expect(await screen.findByText('Front door')).toBeTruthy()
  expect(screen.queryByText('Bolt')).toBeNull()
  // The detail, and the choice of the household with it, stays that of the device that was opened.
  expect(getDetail.mock.lastCall?.[0]).toMatchObject({ deviceId: 101 })
  expect(getDetail.mock.lastCall?.[0]).not.toHaveProperty('choiceFrom')
  fireEvent.click(await button(/^Unlock/))
  expect((await screen.findByRole('dialog')).textContent).toContain('Front door')
})

it('says that a device is not available without the name it was given', async () => {
  getTiles.mockResolvedValue(tiles(null))
  const { container } = draw({ title: 'Safe' })
  expect(await screen.findByText('Not available')).toBeTruthy()
  expect(container.textContent).not.toContain('Safe')
  expect(screen.queryByRole('button')).toBeNull()
})

it('says that it is reading, that it could not, and reads again when asked', async () => {
  let fail: (error: Error) => void = () => undefined
  getDetail.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  draw()
  expect(screen.getByRole('status', { name: 'Reading the device' })).toBeTruthy()
  expect(screen.queryByText('Not available')).toBeNull()
  await act(async () => fail(new Error('no answer')))
  fireEvent.click(await button('Not read, try again'))
  expect(await screen.findByText('Lamp')).toBeTruthy()
})

it('a device that cannot be reached takes no command', async () => {
  getDetail.mockResolvedValue(answer(offlineDetail(101)))
  draw()
  expect(await screen.findByText('Not reachable')).toBeTruthy()
  const bar = screen.getByRole('slider', { name: 'Speed' })
  expect(bar.getAttribute('aria-disabled')).toBe('true')
  expect(bar.getAttribute('aria-valuetext')).toBe('25%')
})

async function answered(question: string, yes: string): Promise<void> {
  const dialog = await screen.findByRole('dialog')
  settlePrompt()
  expect(dialog.textContent).toContain(question)
  expect(sent()).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: yes }))
  await waitFor(() => expect(sent()).toHaveLength(1))
}

it.each([
  ['a lock that opens', lockDetail(101), 'Unlock', 'Unlock Front door?'],
  ['a garage that opens', garageDetail(101), 'Open', 'Open Garage door?'],
  ['what only the device card has words for', updateDetail(101), 'Install', 'Router: Install?'],
  ['an alarm that is disarmed', alarmDetail(101), 'Disarm', 'Disarm House alarm?'],
] as const)('asks first for %s', async (_what, detail, name, question) => {
  getDetail.mockResolvedValue(answer(detail))
  draw()
  fireEvent.click(await button(name))
  await answered(question, name)
})

it('a garage stops at once, and its position is only shown', async () => {
  getDetail.mockResolvedValue(answer(garageDetail(101)))
  draw()
  fireEvent.click(await button('Stop'))
  await waitFor(() => expect(sent()).toMatchObject([{ controlId: 'cover.stop' }]))
  expect(screen.getByText('Position')).toBeTruthy()
  expect(screen.queryByRole('slider')).toBeNull()
})

it('a siren asks before it sounds, also when nobody knows whether it does, never to stop', async () => {
  getDetail.mockResolvedValue(answer(sirenDetail(101, null)))
  draw()
  fireEvent.click(await screen.findByRole('switch'))
  await answered('Sound Siren?', 'Siren')
  cleanup()
  runControl.mockClear()
  getDetail.mockResolvedValue(answer(sirenDetail(101, true)))
  draw()
  fireEvent.click(await screen.findByRole('switch'))
  await waitFor(() => expect(sent()).toMatchObject([{ value: 'off' }]))
})

it('shows the picture of a camera before its history, and opens its live view', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  )
  getDetail.mockResolvedValue(answer(detailOf(camera(101))))
  draw({ title: 'Way in' })
  const picture = await button(/Way in/)
  const history = await button('Last 24 hours')
  expect(picture.compareDocumentPosition(history)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  fireEvent.click(picture)
  expect(await screen.findByText('live view')).toBeTruthy()
})

it('shows no picture for what is not a camera', async () => {
  draw()
  expect(await button('Turn off')).toBeTruthy()
  expect(document.querySelector('[data-camera-state]')).toBeNull()
})

it('says why the hub refused', async () => {
  run.mockResolvedValue({ status: 'refused', reason: 'no-access' })
  draw()
  fireEvent.click(await button('Turn off'))
  expect(await screen.findByText('You cannot do this')).toBeTruthy()
})

const SERIES = {
  key: 'cap:brightness.level',
  scope: '',
  kind: 'gauge',
  unit: '%',
  values: null,
  displayName: 'Brightness',
  source: 'cap',
  firstTs: 0,
  lastTs: 1,
}

it('reads the history of that device alone, and only when it is asked for', async () => {
  listSeries.mockResolvedValue([SERIES])
  readSeries.mockRejectedValue(new Error('no answer'))
  draw()
  const history = await button('Last 24 hours')
  expect(listSeries).not.toHaveBeenCalled()
  fireEvent.click(history)
  await waitFor(() => expect(readSeries).toHaveBeenCalledOnce())
  expect(listSeries).toHaveBeenCalledWith({ deviceId: 101 })
  expect(readSeries.mock.calls[0]?.[0]).toMatchObject({ deviceId: 101, key: SERIES.key })
  expect(await screen.findByText(/The history could not be read/)).toBeTruthy()
})

it('tells a history that is not kept from one that was not read', async () => {
  listSeries.mockRejectedValueOnce(new Error('no answer')).mockResolvedValue([])
  draw()
  fireEvent.click(await button('Last 24 hours'))
  const again = await button('Not read, try again')
  expect(screen.queryByText('No history is kept for this device')).toBeNull()
  fireEvent.click(again)
  expect(await screen.findByText('No history is kept for this device')).toBeTruthy()
})

it('says not available when the hub refuses the device to this person', async () => {
  getDetail.mockRejectedValue(
    Object.assign(new Error('Device 101 is not shared with this user'), {
      data: { code: 'FORBIDDEN' },
    }),
  )
  draw({ title: 'Safe room' })
  expect(await screen.findByText('Not available')).toBeTruthy()
  expect(screen.queryByText('Safe room')).toBeNull()
})

it('tells a device that could not be read from one this person may not see', async () => {
  getDetail.mockResolvedValue(answer(null))
  draw()
  expect(await button('Not read, try again')).toBeTruthy()
  expect(screen.queryByText('Not available')).toBeNull()
})

it('opens a container as its tile draws it: the child, under the name of the container', async () => {
  const child = { ...tile(205, {}), choiceFrom: 101 }
  getTiles.mockResolvedValue(tiles({ ...child, name: 'Air conditioner' }))
  const detail = lampDetail(205, 'Climate')
  getDetail.mockResolvedValue(answer({ ...detail, tile: { ...detail.tile, choiceFrom: 101 } }))
  listSeries.mockResolvedValue([])
  draw()
  expect(await screen.findByText('Air conditioner')).toBeTruthy()
  expect(screen.queryByText('Climate')).toBeNull()
  expect(getTiles.mock.calls[0]?.[0]).toMatchObject({ deviceIds: [101] })
  expect(getDetail.mock.calls[0]?.[0]).toMatchObject({ deviceId: 205, choiceFrom: 101 })
  const toggle = screen.getByRole('switch', { name: 'Follows the day' })
  await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false))
  fireEvent.click(toggle)
  await waitFor(() => expect(sent()).toMatchObject([{ deviceId: 205, choiceFrom: 101 }]))
  fireEvent.click(await button('Last 24 hours'))
  await waitFor(() => expect(listSeries).toHaveBeenCalledWith({ deviceId: 205 }))
})

it('says that the history is not available when the hub refuses it to this person', async () => {
  listSeries.mockRejectedValue(
    Object.assign(new Error('not shared'), { data: { code: 'FORBIDDEN' } }),
  )
  draw()
  fireEvent.click(await button('Last 24 hours'))
  expect(await screen.findByText('Not available')).toBeTruthy()
  expect(screen.queryByText('Not read, try again')).toBeNull()
})
