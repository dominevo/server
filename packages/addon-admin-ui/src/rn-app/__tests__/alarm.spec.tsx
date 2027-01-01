// @vitest-environment jsdom
/** The sheet of an alarm: its modes, the question or the code pad before each, and the panel's answers. */
import { ALARM_OPEN_DEVICES_CODE, type DeviceTile } from '@dominevo/types'
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALARM_STATUS, alarmHome, alarmOff } from '../../dashboards/__fixtures__/controls'
import { action, lampOn } from '../../dashboards/__fixtures__/tiles'
import { answers, dialog, ok, open, pause, yes } from './command-screen'
import { commandError, host, resetHost } from './host-stubs/viewer-kit'
import { deviceWidget, type PageHub, servePage } from './page-hub'

/** Digits that stand nowhere on the keys in this order. */
const CODE = '730519'

/** Armed for home, and its panel takes a code. */
const coded = (): DeviceTile => ({
  ...alarmHome(1),
  primary: action('disarm', 'Disarm', { needsInput: true }),
  rowActions: [],
})

function serve(tile: DeviceTile, status: object = {}): PageHub {
  const hub = servePage([tile])
  host.answers.set('alarmPanel.getStatus', () => ({
    ...ALARM_STATUS,
    codeRequired: true,
    ...status,
  }))
  answers(() => ok())
  host.commands.set('alarmPanel.arm', () => undefined)
  host.commands.set('alarmPanel.disarm', () => undefined)
  return hub
}

const refusedWith = (data: object, code = 'INTERNAL_SERVER_ERROR'): Error =>
  Object.assign(commandError('refused', code), { data, message: `bad code ${CODE}` })

const heldTile = async (): Promise<HTMLElement> => {
  const [first] = await screen.findAllByRole('button', { name: /Alarm|Disarm/ }, { timeout: 3_000 })
  if (!first) throw new Error('no alarm tile')
  fireEvent.contextMenu(first)
  return screen.findByRole('dialog', { name: 'Alarm' }, { timeout: 3_000 })
}
const hold = async (queries?: QueryClient): Promise<HTMLElement> => {
  open(queries)
  return heldTile()
}

const mode = async (sheet: HTMLElement, name: string): Promise<HTMLButtonElement> =>
  (await within(sheet).findByRole('button', { name })) as HTMLButtonElement
const choose = async (sheet: HTMLElement, name: string): Promise<void> => {
  const one = await mode(sheet, name)
  await waitFor(() => expect(one.disabled).toBe(false))
  fireEvent.click(one)
}
const type = (sheet: HTMLElement, code = CODE): void => {
  for (const digit of code) fireEvent.click(within(sheet).getByRole('button', { name: digit }))
}
const dots = (sheet: HTMLElement): number => within(sheet).queryAllByTestId('code-dot').length
const confirm = (sheet: HTMLElement, name = 'Disarm'): HTMLButtonElement =>
  within(sheet).getByRole('button', { name }) as HTMLButtonElement

/** A moment in milliseconds can hold the digits of the code by chance: `dataUpdatedAt` and its like. */
const withoutTimes = (key: string, value: unknown): unknown =>
  key.endsWith('At') && typeof value === 'number' ? undefined : value

/** To the pad with a code typed, ready to be sent. */
const typed = async (queries?: QueryClient): Promise<HTMLElement> => {
  const sheet = await hold(queries)
  await choose(sheet, 'Off')
  type(sheet)
  return sheet
}

beforeEach(() => resetHost())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the sheet of an alarm', () => {
  it('shows its modes with the one it is in marked', async () => {
    serve(coded())
    const sheet = await hold()
    const home = await mode(sheet, 'Home')
    await waitFor(() => expect(home.getAttribute('aria-selected')).toBe('true'))
    await mode(sheet, 'Night')
    await mode(sheet, 'Away')
    expect((await mode(sheet, 'Off')).getAttribute('aria-selected')).toBe('false')
    expect(host.attempts).toHaveLength(0)
  })

  it('takes the code as the yes, shows dots and sends it to the panel', async () => {
    serve(coded())
    const sheet = await typed()
    within(sheet).getByText('Code to disarm')
    expect(dots(sheet)).toBe(CODE.length)
    fireEvent.click(confirm(sheet))
    await pause()
    expect(host.sent.map(({ path, input }) => [path, input])).toEqual([
      ['alarmPanel.disarm', { deviceId: 1, code: CODE }],
    ])
    // Not armed or disarmed until the hub says so.
    expect((await mode(sheet, 'Home')).getAttribute('aria-selected')).toBe('true')
    expect((await mode(sheet, 'Off')).getAttribute('aria-selected')).toBe('false')
  })

  it('takes a panel that does not say whether it wants a code as one that does', async () => {
    serve(alarmOff(1), { state: 'disarmed', codeRequired: null })
    const sheet = await hold()
    await choose(sheet, 'Home')
    within(sheet).getByText('Code to arm: Home')
    expect(host.attempts).toHaveLength(0)
  })

  it('lets a panel that cannot say be operated without a code, asked, and with no code field', async () => {
    serve(alarmOff(1), { state: 'disarmed', codeRequired: null })
    const sheet = await hold()
    await choose(sheet, 'Home')
    type(sheet, '42')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Without a code' }))
    await pause()
    expect(host.attempts).toHaveLength(0)
    await yes('Arm · Home')
    await pause()
    expect(host.sent.map(({ path, input }) => [path, input])).toEqual([
      ['alarmPanel.arm', { deviceId: 1, mode: 'home' }],
    ])
    expect(Object.keys(Object(host.sent[0]?.input))).not.toContain('code')
  })

  it('offers no way around the code of a panel that wants one, or one whose state is not read', async () => {
    serve(coded())
    const sheet = await hold()
    await choose(sheet, 'Night')
    expect(within(sheet).queryByRole('button', { name: 'Without a code' })).toBeNull()
    cleanup()
    resetHost()
    serve(coded(), { codeRequired: null })
    host.answers.set('alarmPanel.getStatus', () => null)
    const unread = await hold()
    await choose(unread, 'Off')
    expect(within(unread).queryByRole('button', { name: 'Without a code' })).toBeNull()
  })

  it('arms with the mode and the code', async () => {
    serve(coded())
    const sheet = await hold()
    await choose(sheet, 'Night')
    type(sheet, '42')
    fireEvent.click(confirm(sheet, 'Arm · Night'))
    await pause()
    expect(host.sent.map((one) => one.input)).toEqual([{ deviceId: 1, mode: 'night', code: '42' }])
  })

  it('asks before it arms a panel that takes no code', async () => {
    serve(alarmOff(1), { state: 'disarmed', codeRequired: false })
    const sheet = await hold()
    await choose(sheet, 'Home')
    await pause()
    expect(host.attempts).toHaveLength(0)
    expect(within(sheet).queryByTestId('code-dots')).toBeNull()
    await yes('Arm home')
    await pause()
    expect(host.sent.map((one) => one.path)).toEqual(['deviceTiles.run'])
  })

  it('asks too for a mode no command of the tile goes to', async () => {
    serve(alarmOff(1), {
      state: 'disarmed',
      codeRequired: false,
      availableModes: ['home', 'vacation'],
    })
    const sheet = await hold()
    await choose(sheet, 'Vacation')
    await pause()
    expect(host.attempts).toHaveLength(0)
    await yes('Arm · Vacation')
    await pause()
    expect(host.sent.map(({ path, input }) => [path, input])).toEqual([
      ['alarmPanel.arm', { deviceId: 1, mode: 'vacation' }],
    ])
  })

  it('opens at a press of a tile whose panel takes a code, sending nothing', async () => {
    serve({ ...coded(), primary: action('disarm', 'Disarm', { needsInput: true }) })
    open()
    const [first] = await screen.findAllByRole('button', { name: /Disarm|Alarm/ })
    if (!first) throw new Error('no alarm tile')
    fireEvent.click(first)
    await screen.findByRole('dialog', { name: 'Alarm' })
    expect(host.attempts).toHaveLength(0)
  })

  it.each([
    [
      'open devices',
      refusedWith({ i18n: { code: ALARM_OPEN_DEVICES_CODE } }),
      'Not armed: something is open',
    ],
    [
      'nobody to take it',
      refusedWith({ capRouteReason: 'node-offline' }),
      'The alarm cannot be reached: nothing was done',
    ],
    ['a plain refusal', refusedWith({}, 'BAD_REQUEST'), 'Refused: check the code'],
    [
      'no proof either way',
      refusedWith({}),
      'We do not know if it worked: look at the state, then check the code',
    ],
    [
      'no answer',
      Object.assign(commandError('unknown'), { message: `lost ${CODE}` }),
      'We do not know if it worked: look at the state, then check the code',
    ],
  ])('says %s in its own words, and offers no second send', async (_, error, words) => {
    serve(coded())
    host.commands.set('alarmPanel.disarm', () => {
      throw error
    })
    const sheet = await typed()
    fireEvent.click(confirm(sheet))
    await within(sheet).findByText(words)
    expect(within(sheet).queryByRole('button', { name: 'Retry' })).toBeNull()
    await pause(100)
    expect(host.attempts).toEqual(['alarmPanel.disarm'])
  })

  it('gives an empty pad back after a refusal', async () => {
    serve(coded())
    host.commands.set('alarmPanel.disarm', () => {
      throw refusedWith({}, 'BAD_REQUEST')
    })
    const sheet = await typed()
    fireEvent.click(confirm(sheet))
    await within(sheet).findByText('Refused: check the code')
    expect(dots(sheet)).toBe(0)
    expect(confirm(sheet).disabled).toBe(true)
    type(sheet, '1')
    expect(dots(sheet)).toBe(1)
  })

  it('sends once: the confirm and the modes do nothing while one is on its way', async () => {
    serve(coded())
    host.commands.set('alarmPanel.disarm', () => new Promise(() => {}))
    const sheet = await typed()
    const yesKey = confirm(sheet)
    fireEvent.click(yesKey)
    fireEvent.click(yesKey)
    await within(sheet).findByText('Sending…')
    expect(dots(sheet)).toBe(0)
    type(sheet)
    expect(dots(sheet)).toBe(0)
    fireEvent.click(confirm(sheet))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    const night = await mode(sheet, 'Night')
    expect(night.disabled).toBe(true)
    fireEvent.click(night)
    expect(within(sheet).queryByTestId('code-dots')).toBeNull()
    expect(host.attempts).toEqual(['alarmPanel.disarm'])
  })

  it('has nothing typed when it is opened again', async () => {
    serve(coded())
    const sheet = await typed()
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Close' })[0] ?? confirm(sheet))
    await waitFor(() => expect(dialog()).toBeNull())
    const again = await heldTile()
    await choose(again, 'Off')
    expect(dots(again)).toBe(0)
  })

  it('goes with its page, and the code with it', async () => {
    const hub = serve(coded())
    hub.tiles.set(2, lampOn(2))
    hub.more = [deviceWidget(2)]
    await typed()
    fireEvent.click(screen.getByRole('tab', { name: 'Upstairs' }))
    await waitFor(() => expect(dialog()).toBeNull())
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }))
    await pause()
    expect(dialog()).toBeNull()
    expect(host.attempts).toHaveLength(0)
  })

  it('keeps the code out of everything but the call that sends it', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((one) =>
      vi.spyOn(console, one),
    )
    for (const answer of [
      () => undefined,
      () => {
        throw refusedWith({}, 'BAD_REQUEST')
      },
      () => {
        throw new Error(`it broke on ${CODE}`)
      },
    ]) {
      resetHost()
      serve(coded())
      host.commands.set('alarmPanel.disarm', answer)
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const sheet = await typed(queries)
      fireEvent.click(confirm(sheet))
      await pause(100)
      const cached = [
        ...queries
          .getQueryCache()
          .getAll()
          .map((one) => [one.queryKey, one.state]),
        ...queries
          .getMutationCache()
          .getAll()
          .map((one) => one.state),
      ]
      expect(queries.getMutationCache().getAll()).toHaveLength(0)
      expect(host.sent).toHaveLength(1)
      for (const [where, kept] of Object.entries({
        cached,
        logs: host.logs,
        warnings: host.warnings,
        places: [...host.places.values()].map((one) => [...one]),
        screen: document.body.innerHTML,
        console: spies.map((one) => one.mock.calls.map(String)),
      })) {
        expect(JSON.stringify(kept, withoutTimes), where).not.toContain(CODE)
      }
      cleanup()
    }
  })
})
