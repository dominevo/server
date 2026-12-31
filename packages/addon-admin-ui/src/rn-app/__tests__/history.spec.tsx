// @vitest-environment jsdom
/**
 * "Chart and details" in a sheet: closed it reads nothing; open it reads one series once per period,
 * says an unanswered read as unanswered, and gives the value and time where the chart is touched.
 */
import type { DeviceHistorySeriesInfo, DeviceTile } from '@dominevo/types'
import { cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lampDetail } from '../../dashboards/__fixtures__/details'
import { lampOn, lockLocked } from '../../dashboards/__fixtures__/tiles'
import { button, open, pause } from './command-screen'
import { change, fireDeviceChange, host, resetHost } from './host-stubs/viewer-kit'
import { type PageHub, servePage } from './page-hub'

const DAY = 24 * 60 * 60_000
const AWAY = 'The hub is not connected: the history is read when it is back'

const series = (key: string, displayName: string): DeviceHistorySeriesInfo => ({
  key,
  scope: '',
  kind: 'gauge',
  unit: '°C',
  displayName,
  source: 'addon',
  values: null,
  firstTs: 0,
  lastTs: Date.now(),
})

/** One reading near the start of what was asked, one near its end: a gap between. */
function answer(input: unknown): unknown {
  const from = Number(Reflect.get(Object(input), 'from'))
  const to = Number(Reflect.get(Object(input), 'to'))
  const point = (t: number, value: number) => ({
    t,
    samples: 1,
    mean: value,
    twMean: value,
    min: value,
    max: value,
    last: value,
    delta: null,
    state: null,
    states: null,
  })
  return {
    resolution: '5m',
    truncated: false,
    series: [
      {
        scope: '',
        derivedFrom: null,
        before: null,
        points: [point(from + 60_000, 19.8), point(to - 60_000, 22.1)],
      },
    ],
  }
}

const asked: { key: string; span: number }[] = []

let hub: PageHub

function serve(tile: DeviceTile = lampOn(1)): void {
  hub = servePage([tile])
  host.answers.set('deviceTiles.getDetail', () => ({
    unchanged: false,
    revision: 'r',
    detail: { ...lampDetail(1), tile },
  }))
  host.answers.set('deviceHistory.listSeries', () => [series('addon:x/temp', 'Temperature')])
  host.answers.set('deviceHistory.query', (input) => {
    asked.push({
      key: String(Reflect.get(Object(input), 'key')),
      span: Number(Reflect.get(Object(input), 'to')) - Number(Reflect.get(Object(input), 'from')),
    })
    return answer(input)
  })
}

const historyCalls = (): string[] => host.calls.filter((one) => one.startsWith('deviceHistory.'))

const openSheet = async (name = 'Lamp'): Promise<HTMLElement> => {
  open()
  fireEvent.contextMenu(await button(name))
  return screen.findByRole('dialog', { name }, { timeout: 3_000 })
}
const toggle = (shown: HTMLElement): HTMLElement =>
  within(shown).getByRole('button', { name: 'Chart and details' })
const openHistory = async (name = 'Lamp'): Promise<HTMLElement> => {
  const shown = await openSheet(name)
  fireEvent.click(toggle(shown))
  return shown
}
const samples = (shown: HTMLElement): readonly (number | null)[] =>
  JSON.parse(within(shown).getByTestId('sparkline').getAttribute('data-samples') ?? '[]')

beforeEach(() => {
  resetHost()
  asked.length = 0
})
afterEach(() => cleanup())

describe('chart and details', () => {
  it('is closed at first, and reads nothing while it is', async () => {
    serve()
    const shown = await openSheet()
    expect(toggle(shown).getAttribute('aria-expanded')).toBe('false')
    await pause(200)
    expect(historyCalls()).toEqual([])
    expect(within(shown).queryByTestId('sparkline')).toBeNull()
  })

  it('reads the day once, the week once, and neither again when it is chosen back', async () => {
    serve()
    const shown = await openHistory()
    await within(shown).findByTestId('sparkline')
    expect(asked).toEqual([{ key: 'addon:x/temp', span: DAY }])
    expect(samples(shown)).toHaveLength(48)
    fireEvent.click(within(shown).getByRole('button', { name: 'Week' }))
    await waitFor(() => expect(samples(shown)).toHaveLength(168))
    expect(asked[1]).toEqual({ key: 'addon:x/temp', span: 7 * DAY })
    fireEvent.click(within(shown).getByRole('button', { name: 'Day' }))
    fireEvent.click(toggle(shown))
    fireEvent.click(toggle(shown))
    await within(shown).findByTestId('sparkline')
    await pause(100)
    expect(asked).toHaveLength(2)
    expect(historyCalls().filter((one) => one === 'deviceHistory.listSeries')).toHaveLength(1)
  })

  it('keeps unknown stretches as gaps and writes the range in the unit of the hub', async () => {
    serve()
    const shown = await openHistory()
    await within(shown).findByTestId('sparkline')
    expect(
      samples(shown)
        .slice(1, -1)
        .every((one) => one === null),
    ).toBe(true)
    within(shown).getByText('Min 19.8° · Max 22.1°')
  })

  it('writes the values in the language of the person', async () => {
    serve()
    host.language = 'it'
    const shown = await openSheet()
    fireEvent.click(within(shown).getByRole('button', { name: 'Grafico e dettagli' }))
    await within(shown).findByText('Min 19,8° · Max 22,1°')
  })

  it('gives the value and the time where it is touched, and says a gap as one', async () => {
    serve()
    host.widths.set('history-chart', 470)
    const shown = await openHistory()
    const chart = await within(shown).findByTestId('history-chart')
    const touch = (x: number, as = 'locationX'): void => {
      const event = createEvent.click(chart)
      Object.defineProperty(event, as, { value: x })
      fireEvent(chart, event)
    }
    touch(470)
    await within(shown).findByText(/^22\.1° · \d{1,2}:\d{2}/)
    touch(230)
    await within(shown).findByText(/^No value · /)
    // As a browser says it.
    touch(470, 'offsetX')
    await within(shown).findByText(/^22\.1° · /)
  })

  it('draws the line in the colour a tile draws it', async () => {
    serve()
    const shown = await openHistory()
    const line = await within(shown).findByTestId('sparkline')
    expect(line.getAttribute('data-tone')).toBe('info')
  })

  it('says the hub is away instead of reading, and reads when it is back', async () => {
    serve()
    const shown = await openSheet()
    change({ status: 'offline' })
    await within(shown).findByRole('alert')
    fireEvent.click(toggle(shown))
    await within(shown).findByText(AWAY)
    expect(within(shown).queryByText('Reading the history…')).toBeNull()
    expect(historyCalls()).toHaveLength(0)
    change({ status: 'connected' })
    await within(shown).findByTestId('sparkline')
  })

  it('does not say there is no data while the read is unanswered', async () => {
    serve()
    host.answers.set('deviceHistory.query', () => new Promise(() => {}))
    const shown = await openHistory()
    await within(shown).findByText('Reading the history…')
    await pause(100)
    expect(within(shown).queryByText(/No readings/)).toBeNull()
  })

  it('says a read that failed, and reads again', async () => {
    serve()
    let tries = 0
    host.answers.set('deviceHistory.query', (input) => {
      tries += 1
      if (tries === 1) throw new Error('boom')
      return answer(input)
    })
    const shown = await openHistory()
    await within(shown).findByText('The history could not be read')
    fireEvent.click(within(shown).getByRole('button', { name: 'Retry' }))
    await within(shown).findByTestId('sparkline')
  })

  it('says it is not for this person when the hub refuses', async () => {
    serve()
    host.answers.set('deviceHistory.listSeries', () => {
      throw Object.assign(new Error('no'), { data: { code: 'FORBIDDEN' } })
    })
    const shown = await openHistory()
    await within(shown).findByText('The history of this device is not available to you')
  })

  it('says an answered nothing as nothing', async () => {
    serve()
    host.answers.set('deviceHistory.listSeries', () => [])
    const shown = await openHistory()
    await within(shown).findByText('This device keeps no readings to chart')
  })
})

const row = (over: object) => ({
  id: String(Math.random()),
  deviceId: 1,
  at: Date.parse('2026-05-04T08:30:00'),
  capName: 'lock-control',
  field: 'state',
  from: 'locked',
  to: 'unlocked',
  outcome: 'device',
  actor: { kind: 'device' },
  ...over,
})

describe('the last openings of a lock', () => {
  const transitions = (rows: readonly object[]) => () => ({ transitions: rows, nextCursor: null })

  it('says who and when, and leaves out what is not an opening', async () => {
    serve(lockLocked(1, 'Front door'))
    host.answers.set('deviceHistory.listSeries', () => [])
    host.answers.set(
      'deviceTransitions.listTransitions',
      transitions([
        row({
          actor: {
            kind: 'device',
            principal: {
              kind: 'lock-user',
              userRef: '2',
              name: 'Robin',
              method: 'pin',
              source: 'x',
            },
          },
        }),
        row({ to: 'locked', from: 'unlocked' }),
        row({
          outcome: 'ok',
          actor: { kind: 'user', userId: 'u', username: 'alex', credential: 'session' },
          command: { commandId: 'c', method: 'unlock', args: {}, requestedAt: 1 },
        }),
      ]),
    )
    const shown = await openHistory('Front door')
    await within(shown).findByText('Opened by Robin')
    within(shown).getByText('Unlock sent by alex')
    within(shown).getByText(
      "Last 2 openings. A request and the lock's report of it are listed separately.",
    )
    expect(within(shown).getAllByTestId('opening')).toHaveLength(2)
    expect(within(shown).queryByText('This device keeps no readings to chart')).toBeNull()
  })

  const sent = (method: string, outcome: string) =>
    row({
      outcome,
      actor: { kind: 'user', userId: 'u', username: 'alex', credential: 'session' },
      command: { commandId: method, method, args: {}, requestedAt: 1 },
    })

  const lockHistory = async (rows: readonly object[], nextCursor: string | null = null) => {
    serve(lockLocked(1, 'Front door'))
    host.answers.set('deviceHistory.listSeries', () => [])
    host.answers.set('deviceTransitions.listTransitions', () => ({
      transitions: rows,
      nextCursor,
    }))
    const shown = await openHistory('Front door')
    await within(shown).findByText('Latest openings')
    await pause(100)
    return shown
  }

  it('says a latch release in words of its own', async () => {
    const shown = await lockHistory([sent('open', 'ok')])
    within(shown).getByText('Latch release sent by alex')
    expect(within(shown).queryByText(/^Unlock sent/)).toBeNull()
  })

  it('leaves out an unlock and a release that did not go through', async () => {
    const shown = await lockHistory([sent('unlock', 'failed'), sent('open', 'failed')])
    within(shown).getByText('No openings recorded')
    expect(within(shown).queryAllByTestId('opening')).toHaveLength(0)
  })

  it('does not say there was none where older records were not read', async () => {
    const shown = await lockHistory([row({ to: 'locked', from: 'unlocked' })], 'older')
    within(shown).getByText('No openings among the latest entries')
  })

  it('shows the last five records, and reads them again when the lock changes', async () => {
    const rows = Array.from({ length: 7 }, () => row({}))
    const shown = await lockHistory([row({})])
    expect(within(shown).getAllByTestId('opening')).toHaveLength(1)
    host.answers.set('deviceTransitions.listTransitions', () => ({
      transitions: rows,
      nextCursor: null,
    }))
    hub.tiles.set(1, { ...lockLocked(1, 'Front door'), at: 2 })
    fireDeviceChange(1)
    await waitFor(() => expect(within(shown).getAllByTestId('opening')).toHaveLength(5), {
      timeout: 3_000,
    })
  })

  it('leaves the section out where the hub keeps no such history', async () => {
    serve(lockLocked(1, 'Front door'))
    host.answers.set('deviceHistory.listSeries', () => [])
    const shown = await openHistory('Front door')
    await pause(150)
    expect(within(shown).queryByText('Latest openings')).toBeNull()
  })

  it('is not asked for another kind of device, nor while closed', async () => {
    serve()
    await openHistory()
    await pause(150)
    expect(host.calls.filter((one) => one.startsWith('deviceTransitions'))).toEqual([])
    cleanup()
    resetHost()
    serve(lockLocked(1, 'Front door'))
    await openSheet('Front door')
    await pause(150)
    expect(host.calls.filter((one) => one.startsWith('deviceTransitions'))).toEqual([])
  })
})
