/**
 * What only the sheet has: the code of an alarm and the keys of a remote. The hub's client refuses
 * whatever a person who is not an administrator may not call.
 */
import { CommandOutcomeUnknownError } from '@dominevo/sdk'
import type { DeviceDetail } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { alarmWithCode } from '../../__fixtures__/controls'
import { detailOf } from '../../__fixtures__/details'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { forbidden, type HubAnswer, personClient } from '../../__fixtures__/person-client'
import { action, playerOff, text } from '../../__fixtures__/tiles'
import { WidgetTapsContext } from '../../widgets/Tap'
import { DeviceDetailView } from '../DeviceDetailView'

const hub = vi.hoisted((): { client: unknown } => ({ client: null }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => hub.client,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const CODE = '4711'
const onClose = vi.fn()
const openDevice = vi.fn()
const arm = vi.fn<HubAnswer>()
const disarm = vi.fn<HubAnswer>()
const sendCommand = vi.fn<HubAnswer>()
const getLayout = vi.fn<HubAnswer>()
const PANEL = {
  state: 'disarmed',
  availableModes: ['home', 'away'],
  codeRequired: true,
  lastChangedAt: 0,
}
const key = (id: string, role: string, col: number) => ({
  id,
  role,
  label: id,
  row: 0,
  col,
  rowSpan: 1,
  colSpan: 1,
})
const LAYOUT = { columns: 3, buttons: [key('Up', 'up', 0), key('Home key', 'home', 1)] }

let detail: DeviceDetail
let panel: object
let refused: readonly string[] = []
let queries: QueryClient
const logged: unknown[][] = []

const answered = (error: string, code = 'INTERNAL_SERVER_ERROR', i18n?: string): Error =>
  Object.assign(new Error(error), { data: { code, ...(i18n && { i18n: { code: i18n } }) } })

beforeEach(() => {
  detail = detailOf(alarmWithCode(101))
  panel = PANEL
  logged.length = 0
  for (const mock of [onClose, openDevice, arm, disarm, sendCommand, getLayout]) mock.mockReset()
  arm.mockResolvedValue(undefined)
  disarm.mockResolvedValue(undefined)
  getLayout.mockResolvedValue(LAYOUT)
  sendCommand.mockResolvedValue({ status: 'sent', sends: 1 })
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...said: unknown[]) => void logged.push(said))
  }
  const made = personClient({
    'deviceTiles.listSections': async () => NO_CONTAINERS,
    'deviceTiles.getTiles': async () => ({ unchanged: false, revision: 't', tiles: [detail.tile] }),
    'deviceTiles.getDetail': async () => ({ unchanged: false, revision: 'd', detail }),
    'alarmPanel.getStatus': async () => panel,
    'alarmPanel.arm': arm,
    'alarmPanel.disarm': disarm,
    'remote.getLayout': getLayout,
    'remote.getAssumedStatus': async () => null,
    'remote.sendCommand': sendCommand,
    'mediaPlayerCommands.describe': async () => ({
      power: 'none',
      sources: [],
      roles: [
        { role: 'up', resolution: 'native', label: 'Up' },
        { role: 'home', resolution: 'absent', label: 'Home' },
      ],
    }),
  })
  hub.client = made.client
  refused = made.refused
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  expect(refused).toEqual([])
})

function draw(inSheet = true) {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const taps = { pageTitle: () => undefined, openPage: () => undefined, openDevice }
  return render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <WidgetTapsContext.Provider value={inSheet ? null : taps}>
            <DeviceDetailView callerId="bob" deviceId={101} {...(inSheet && { onClose })} />
          </WidgetTapsContext.Provider>
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const typeCode = async (): Promise<void> => {
  await screen.findByTestId('alarm-code')
  for (const digit of CODE) fireEvent.click(screen.getByTestId(`dc-code-${digit}`))
}
const submit = (): HTMLButtonElement => screen.getByTestId<HTMLButtonElement>('dc-code-submit')

/** A moment in milliseconds can hold the digits of the code by chance: `dataUpdatedAt` and its like. */
const withoutTimes = (key: string, value: unknown): unknown =>
  key.endsWith('At') && typeof value === 'number' ? undefined : value

/** The code is in no answer kept, nowhere on the page, in no address and in no log. */
function expectNowhere(): void {
  const cached = [...queries.getQueryCache().getAll(), ...queries.getMutationCache().getAll()]
  expect(
    JSON.stringify(
      cached.map(({ state }) => state),
      withoutTimes,
    ),
  ).not.toContain(CODE)
  expect(document.documentElement.outerHTML).not.toContain(CODE)
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(CODE)
  expect(window.location.href).not.toContain(CODE)
  expect(logged.flat().map(String).join('\n')).not.toContain(CODE)
}

it('asks for the code before anything is sent, and arms the mode that was chosen', async () => {
  draw()
  expect(await screen.findByText('Arm · Away: enter the code')).toBeTruthy()
  expect(submit().disabled).toBe(true)
  fireEvent.click(await screen.findByRole('button', { name: 'Home' }))
  await typeCode()
  expect(submit().textContent).toBe('Arm · Home')
  expect(arm).not.toHaveBeenCalled()
  expectNowhere()
  fireEvent.click(submit())
  await waitFor(() => expect(arm).toHaveBeenCalledOnce())
  expect(arm.mock.calls[0]?.[0]).toEqual({ deviceId: 101, mode: 'home', code: CODE })
})

it('forgets the digits when somebody else changes what the key does meanwhile', async () => {
  draw()
  fireEvent.click(await screen.findByRole('button', { name: 'Home' }))
  await typeCode()
  expect(submit().disabled).toBe(false)
  const on = { ...detail.tile, state: 'armed_home', stateText: text('Armed home') }
  detail = detailOf({ ...on, primary: action('disarm', 'Disarm', { needsInput: true }) })
  panel = { ...PANEL, state: 'armed_home' }
  await act(async () => void (await queries.invalidateQueries()))
  await waitFor(() => expect(submit().textContent).toBe('Disarm'))
  expect(submit().disabled).toBe(true)
  fireEvent.click(submit())
  expect(disarm).not.toHaveBeenCalled()
  expect(arm).not.toHaveBeenCalled()
})

it('turns off an alarm that is on, and closes once it is', async () => {
  const on = { ...detail.tile, state: 'armed_home', stateText: text('Armed home') }
  detail = detailOf({ ...on, primary: action('disarm', 'Disarm', { needsInput: true }) })
  panel = { ...PANEL, state: 'armed_home' }
  disarm.mockImplementation(async () => {
    detail = detailOf(alarmWithCode(101))
  })
  draw()
  await typeCode()
  fireEvent.click(submit())
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(disarm.mock.calls[0]?.[0]).toEqual({ deviceId: 101, code: CODE })
  expectNowhere()
})

it.each([
  ['a wrong code', answered(`refused ${CODE}`), 'Not accepted: check the code and try again'],
  ['no right', forbidden(), 'You cannot do this'],
  [
    'something open',
    answered('open', 'PRECONDITION_FAILED', 'alarm.open-devices'),
    'Not armed: something is open',
  ],
  ['no answer', new CommandOutcomeUnknownError(), 'No answer: it may have run'],
])('says %s in the sheet, which stays open and forgets the code', async (_what, error, said) => {
  arm.mockRejectedValue(error)
  draw()
  await typeCode()
  fireEvent.click(submit())
  expect((await screen.findByRole('alert')).textContent).toBe(said)
  expect(onClose).not.toHaveBeenCalled()
  expect(submit().disabled).toBe(true)
  expect(screen.getByRole('status', { name: 'Code' }).textContent).toBe('—')
  expectNowhere()
})

it('says that an alarm that took the command has not changed', async () => {
  draw()
  await typeCode()
  vi.useFakeTimers()
  await act(async () => void fireEvent.click(submit()))
  await act(async () => void (await vi.advanceTimersByTimeAsync(11_000)))
  expect(screen.getByRole('alert').textContent).toMatch(/^The alarm has not changed/)
  expect(onClose).not.toHaveBeenCalled()
})

it('outside the sheet the action that wants a code opens the sheet', async () => {
  draw(false)
  fireEvent.click(await screen.findByRole('button', { name: 'Arm away' }))
  expect(openDevice.mock.calls).toEqual([[101]])
  expect(screen.queryByTestId('alarm-code')).toBeNull()
  expect(arm).not.toHaveBeenCalled()
})

it('presses the keys of a remote that do something, and says what was refused', async () => {
  detail = detailOf(playerOff(101))
  draw()
  fireEvent.click(await screen.findByRole('button', { name: 'Up' }))
  await waitFor(() => expect(sendCommand).toHaveBeenCalledOnce())
  expect(sendCommand.mock.calls[0]?.[0]).toEqual({ deviceId: 101, role: 'up', repeat: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Home key' }))
  sendCommand.mockResolvedValue({ status: 'refused', reason: 'no-transmitter' })
  fireEvent.click(screen.getByRole('button', { name: 'Up' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This remote has no infrared transmitter.',
  )
  expect(sendCommand).toHaveBeenCalledTimes(2)
})

it('a remote that was not read is asked again, and is never called one without keys', async () => {
  detail = detailOf(playerOff(101))
  getLayout.mockRejectedValueOnce(new Error('no answer'))
  draw()
  fireEvent.click(await screen.findByRole('button', { name: 'Not read, try again' }))
  expect(await screen.findByRole('button', { name: 'Up' })).toBeTruthy()
  cleanup()
  getLayout.mockResolvedValue(null)
  draw()
  expect(await screen.findByText('This remote has no keys to press.')).toBeTruthy()
})
