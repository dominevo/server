/** The next events of the calendars on a page of the phone. */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { open } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

const CARD: Cells = { w: 4, h: 3 }
const HOUR_MS = 3_600_000
/**
 * The clock of the screen, whatever its zone. The night after this Saturday the clocks of Europe go
 * on by an hour: run with TZ=Europe/Rome to cross it.
 */
const at = (day: number, hour: number, minute = 0): number =>
  new Date(2027, 2, day, hour, minute).getTime()
const NOW = at(27, 18)

beforeEach(() => {
  resetHost()
  host.dateLocale = 'en-GB'
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    shouldAdvanceTime: true,
  })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const calendar = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  source: 'imported',
  enabled: true,
  writes: [],
  color: '#3366aa', // ui-check-ok: a calendar's own colour, as the hub sends it
  defaultColor: '#3366aa', // ui-check-ok: as above
  visible: true,
  ...over,
})
const event = (id: string, title: string, startMs: number, endMs: number, over: object = {}) => ({
  id,
  calendarId: 'home',
  title,
  startMs,
  endMs,
  ...over,
})
const allDay = (id: string, title: string, start: string, end: string) =>
  event(id, title, Date.parse(start), Date.parse(end), { allDay: true })

const DINNER = event('e1', 'Dinner', at(27, 20, 30), at(27, 22))

function serve(
  events: readonly unknown[] | (() => unknown) = [DINNER],
  calendars: readonly unknown[] | (() => unknown) = [calendar('home', 'Family')],
  settings: Record<string, unknown> = {},
  cells: Cells = CARD,
): void {
  servePage([], [widget('agenda01', 'agenda', [], settings)], cells)
  host.answers.set('calendarsRead.listEvents', typeof events === 'function' ? events : () => events)
  host.answers.set(
    'calendarsRead.listCalendars',
    typeof calendars === 'function' ? calendars : () => calendars,
  )
}
const said = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })
const pass = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const refused = (): never => {
  throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
}
const broken = (): never => {
  throw new Error('broken')
}

describe('the agenda on a page of the phone', () => {
  it('lists what is to come with its day, its time and its calendar', async () => {
    serve([
      DINNER,
      event('e2', 'Dentist', at(28, 9), at(28, 10)),
      allDay('e3', 'Birthday', '2027-03-28', '2027-03-29'),
      event('e4', 'Meeting', at(29, 9), at(29, 10)),
    ])
    open()
    await said('Dinner')
    screen.getByText('Agenda')
    screen.getByText('20:30')
    screen.getByText('Tomorrow 09:00')
    screen.getByText('Tomorrow, all day')
    screen.getByText(/^Mon,? 29 Mar 09:00$/)
    expect(screen.getAllByText('Family')).toHaveLength(4)
    screen.getByLabelText('Dinner, 20:30, Family')
  })

  it('keeps one event of several days, and says one is under way', async () => {
    serve([
      allDay('e1', 'Holiday', '2027-03-26', '2027-03-30'),
      event('e2', 'Works', at(26, 8), at(28, 8)),
    ])
    open()
    await said('Holiday')
    expect(screen.getAllByText('Holiday')).toHaveLength(1)
    screen.getByText('All day')
    screen.getByText('Under way')
  })

  it('asks only for the chosen calendars, from midnight for two weeks', async () => {
    const asked: unknown[] = []
    serve([DINNER], undefined, { calendarIds: ['home'] })
    host.answers.set('calendarsRead.listEvents', (input) => {
      asked.push(input)
      return [DINNER]
    })
    open()
    await said('Dinner')
    expect(asked[0]).toEqual({
      startMs: at(27, 0),
      // Two weeks on, April.
      endMs: at(27 + 14, 0),
      calendarIds: ['home'],
    })
  })

  it('says there is nothing only when both reads answered so', async () => {
    let answer: (calendars: unknown) => void = () => {}
    serve([], () => new Promise((resolve) => (answer = resolve)))
    open()
    await said('Reading')
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
    act(() => answer([calendar('home', 'Family')]))
    await said('Nothing in the next two weeks')
  })

  it('names a calendar the hub cannot read instead of calling it empty', async () => {
    serve(
      [],
      [
        calendar('home', 'Family'),
        calendar('work', 'Work', { readBlocked: { reason: 'unreachable' } }),
      ],
    )
    open()
    await said('Not read: Work')
    expect(screen.queryByText(/Nothing in the next/)).toBeNull()
  })

  it('offers to read the calendars again where they were not read', async () => {
    serve([], broken)
    open()
    await said('Calendars not read, try again')
    host.answers.set('calendarsRead.listCalendars', () => [calendar('home', 'Family')])
    fireEvent.click(screen.getByRole('button', { name: /Calendars not read/ }))
    await said('Nothing in the next two weeks')
  })

  it('says that the chosen calendars are gone', async () => {
    serve([], undefined, { calendarIds: ['old'] })
    open()
    await said('The calendars chosen here no longer exist')
  })

  it('tells refused and unread apart', async () => {
    serve(refused, refused)
    open()
    await said('Not available')
    cleanup()
    serve(broken)
    open()
    await said('Could not be read. Tap to retry')
    host.answers.set('calendarsRead.listEvents', () => [DINNER])
    fireEvent.click(screen.getByRole('button', { name: /Could not be read/ }))
    await said('Dinner')
  })

  it('marks as old what could not be read again, and asks nothing while nobody looks', async () => {
    serve()
    open()
    await said('Dinner')
    host.answers.set('calendarsRead.listEvents', broken)
    await pass(6 * 60_000)
    screen.getByLabelText(/Old value/)
    screen.getByText('Dinner')
    act(() => change({ frameActive: false }))
    const asked = host.calls.length
    await pass(30 * 60_000)
    expect(host.calls).toHaveLength(asked)
  })

  it('drops an event that ended while the page was looked at', async () => {
    serve([DINNER])
    open()
    await said('Dinner')
    await pass(4 * HOUR_MS + 60_000)
    expect(screen.queryByText('Dinner')).toBeNull()
  })

  it('is one line in one row: the next event', async () => {
    serve(undefined, undefined, {}, { w: 2, h: 1 })
    open()
    await said('20:30 Dinner')
  })
})
