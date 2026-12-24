// @vitest-environment jsdom
/**
 * Changing the calendar of an event from the edit form (planning#1501), over the fake host: the Change row exists only
 * for a session that may delete in the event's calendar and only when a destination exists; a repeating event moves
 * alone and says so; the hub's answers are shown case by case.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarNotifyProvider } from '../calendar-notify-context.js'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { CalendarScreen } from '../CalendarScreen.js'
import { host, resetHost, setHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock(
  'react-native-safe-area-context',
  async () => (await import('./host-stubs/fake-host.js')).safeArea,
)
vi.mock(
  '@react-navigation/native',
  async () => (await import('./host-stubs/fake-host.js')).navigation,
)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const NOW = new Date()
const at = (hour: number): number =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hour).getTime()

const calendar = (id: string, name: string, over: Record<string, unknown> = {}): object => ({
  id,
  name,
  source: 'addon',
  enabled: true,
  writes: ['create', 'update', 'delete'],
  color: '#336699',
  defaultColor: '#336699',
  visible: true,
  instanceId: 'acct-a',
  ...over,
})
const FAMILY = calendar('hub:family', 'Family')
const WORK = calendar('hub:work', 'Work')
const dentist = {
  id: 'e1',
  calendarId: 'hub:family',
  title: 'Dentist',
  startMs: at(10),
  endMs: at(11),
}
const weekly = { ...dentist, seriesId: 's1' }

function useHub(
  options: {
    readonly calendars?: readonly object[]
    readonly event?: object
    readonly extra?: Record<string, unknown>
  } = {},
): void {
  host.hub = {
    'calendarsRead.listCalendars': options.calendars ?? [FAMILY, WORK],
    'calendarsRead.listEvents': [options.event ?? dentist],
    ...options.extra,
  }
}

type View = ReturnType<typeof render>
const mount = (): View =>
  render(createElement(CalendarPrefsProvider, null, createElement(CalendarScreen)))
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const noForm = (view: View): boolean => view.queryByTestId('calendar-form-title') === null

async function openEdit(view: View): Promise<void> {
  fireEvent.click(await view.findByLabelText(/^Dentist,/))
  await view.findByTestId('calendar-form-save')
}
async function pickWork(view: View): Promise<void> {
  fireEvent.click(view.getByTestId('calendar-form-calendar'))
  fireEvent.click(await view.findByText('Work'))
}
const save = (view: View): void => void fireEvent.click(view.getByTestId('calendar-form-save'))
const errorText = (view: View): Promise<string> =>
  waitFor(() => view.getByTestId('calendar-form-error')).then((el) => el.textContent ?? '')

interface Deferred {
  readonly promise: Promise<unknown>
  readonly resolve: (value: unknown) => void
}
function deferred(): Deferred {
  let resolve: (value: unknown) => void = () => undefined
  const promise = new Promise<unknown>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const moveCalls: unknown[] = []
/** A move handler that records each input and answers the given results in order, the last one for any further call. */
function recording(...answers: unknown[]): (input: unknown) => unknown {
  let n = 0
  return (input) => {
    moveCalls.push(input)
    return answers[Math.min(n++, answers.length - 1)]
  }
}

beforeEach(() => {
  resetHost()
  moveCalls.length = 0
})
afterEach(cleanup)

describe('the Change row', () => {
  it('shows the current calendar with Change when a destination exists and the session may delete', async () => {
    useHub()
    const view = mount()
    await openEdit(view)
    expect(view.getByTestId('calendar-form-calendar').textContent).toContain('Family')
    expect(view.getByTestId('calendar-form-calendar').textContent).toContain('Change')
  })
  it('is hidden for a calendar that lists no delete', async () => {
    useHub({
      calendars: [calendar('hub:family', 'Family', { writes: ['create', 'update'] }), WORK],
    })
    const view = mount()
    await openEdit(view)
    expect(view.getByTestId('calendar-form-calendar').textContent).not.toContain('Change')
  })
  it('is hidden for a session without the edit feature', async () => {
    useHub()
    setHost({ feature: 'denied' })
    const view = mount()
    fireEvent.click(await view.findByLabelText(/^Dentist,/))
    expect(view.queryByTestId('calendar-form-calendar')).toBeNull()
  })
  it('is hidden when there is no destination', async () => {
    useHub({ calendars: [FAMILY] })
    const view = mount()
    await openEdit(view)
    expect(view.getByTestId('calendar-form-calendar').textContent).not.toContain('Change')
  })
  it('a repeating event is offered only calendars of its own account', async () => {
    useHub({
      event: weekly,
      calendars: [FAMILY, WORK, calendar('hub:other', 'Other', { instanceId: 'acct-b' })],
    })
    const view = mount()
    await openEdit(view)
    fireEvent.click(view.getByTestId('calendar-form-calendar'))
    expect(await view.findByText('Work')).toBeTruthy()
    expect(view.queryByText('Other')).toBeNull()
  })
})

describe('Save with another calendar', () => {
  it('moves and closes the form', async () => {
    useHub({ extra: { 'calendarsEdit.moveEvent': recording({ ok: true }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(moveCalls).toEqual([
      { calendarId: 'hub:family', eventId: 'e1', targetCalendarId: 'hub:work' },
    ])
  })

  it('reloads the events after the move', async () => {
    let reads = 0
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording({ ok: true }),
        'calendarsRead.listEvents': () => ((reads += 1), [dentist]),
      },
    })
    const view = mount()
    await openEdit(view)
    const before = reads
    await pickWork(view)
    save(view)
    await waitFor(() => expect(reads).toBeGreaterThan(before))
  })

  it('a refusal that names losses is asked once, then sent again with exactly those accepted', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording(
          { ok: false, reason: 'would-lose', losses: ['guests', 'reminders'] },
          { ok: true },
        ),
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(host.askedMessages).toEqual(['The new calendar cannot keep: the guests, the reminders.'])
    expect(moveCalls[1]).toMatchObject({ accept: ['guests', 'reminders'] })
  })

  it('a loss the app does not know is named generically, asked, and sent back', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording(
          { ok: false, reason: 'would-lose', losses: ['hologram'] },
          { ok: true },
        ),
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(host.askedMessages).toEqual([
      'The new calendar cannot keep: something else this event has.',
    ])
    expect(moveCalls[1]).toMatchObject({ accept: ['hologram'] })
  })

  it('declining the question leaves the form open and sends nothing more', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording({
          ok: false,
          reason: 'would-lose',
          losses: ['guests'],
        }),
      },
    })
    setHost({ confirmAnswer: false })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(host.asked.length).toBe(1))
    await later(40)
    expect(moveCalls.length).toBe(1)
    expect(noForm(view)).toBe(false)
  })

  it('an unknown outcome closes the form, reloads, tells to check both calendars, and does not retry', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording({
          ok: false,
          reason: 'source-unavailable',
          outcomeUnknown: true,
        }),
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
    expect(host.notices[0]?.message).toBe(
      'The event may have moved, and your other changes may not have been saved. Check both calendars before trying again.',
    )
    await later(40)
    expect(moveCalls.length).toBe(1)
  })

  it('a call that fails without an answer is neutral, reloads, closes the form and does not retry', async () => {
    let reads = 0
    useHub({
      extra: {
        'calendarsRead.listEvents': () => (reads += 1, [dentist]),
        'calendarsEdit.moveEvent': (input: unknown) => {
          moveCalls.push(input)
          throw new Error('not connected')
        },
      },
    })
    const view = mount()
    await openEdit(view)
    const before = reads
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    await waitFor(() => expect(reads).toBeGreaterThan(before))
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
    expect(host.notices[0]?.message).toBe(
      'The move could not be confirmed, and your other changes may not have been saved. Check both calendars before trying again.',
    )
    await later(40)
    expect(moveCalls.length).toBe(1)
  })

  it('the notice waits for the form to finish dismissing', async () => {
    useHub({ extra: { 'calendarsEdit.moveEvent': recording({ ok: true, leftInSource: { reason: 'source-failed' } }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(host.notices.length).toBe(0)
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
  })

  it('a second tap on Save while the move is in flight sends nothing', async () => {
    const answer = deferred()
    useHub({ extra: { 'calendarsEdit.moveEvent': recording(answer.promise) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    save(view)
    await later(30)
    expect(moveCalls.length).toBe(1)
    answer.resolve({ ok: true })
    await waitFor(() => expect(noForm(view)).toBe(true))
  })

  it('a form closed while the move is in flight is not asked about losses and is not resent', async () => {
    const answer = deferred()
    useHub({ extra: { 'calendarsEdit.moveEvent': recording(answer.promise, { ok: true }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    fireEvent.click(view.getByText('Cancel'))
    await waitFor(() => expect(noForm(view)).toBe(true))
    answer.resolve({ ok: false, reason: 'would-lose', losses: ['guests'] })
    await later(60)
    expect(host.asked).toEqual([])
    expect(moveCalls.length).toBe(1)
  })

  it('a hub that keeps naming new losses ends with the plain failed text, form open', async () => {
    let n = 0
    useHub({
      extra: {
        'calendarsEdit.moveEvent': (input: unknown) => {
          moveCalls.push(input)
          return { ok: false, reason: 'would-lose', losses: [`loss-${(n += 1)}`] }
        },
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    expect(await errorText(view)).toBe('The event could not be moved.')
    expect(noForm(view)).toBe(false)
    expect(host.asked.length).toBe(10)
  })

  it('several unknown losses are named by one generic phrase', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording(
          { ok: false, reason: 'would-lose', losses: ['hologram', 'teleport'] },
          { ok: true },
        ),
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(host.askedMessages).toEqual(['The new calendar cannot keep: something else this event has.'])
    expect(moveCalls[1]).toMatchObject({ accept: ['hologram', 'teleport'] })
  })

  it('a copy left in the source closes the form with a notice', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording({
          ok: true,
          leftInSource: { reason: 'source-failed' },
        }),
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    await waitFor(() => expect(host.notices.length).toBe(1))
    expect(host.notices[0]?.message).toContain('may still be in the old one')
  })

  it('changes that were not saved after the move close the form with a notice', async () => {
    useHub({
      extra: {
        'calendarsEdit.moveEvent': recording({
          ok: true,
          changesNotSaved: { reason: 'source-failed' },
        }),
      },
    })
    const view = mount()
    await openEdit(view)
    fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Dentist 2' } })
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    await waitFor(() => expect(host.notices.length).toBe(1))
    expect(host.notices[0]?.message).toContain('other changes were not saved')
    expect(moveCalls[0]).toMatchObject({ event: { title: 'Dentist 2' } })
  })

  it('changes that may not have been saved say so', async () => {
    useHub({ extra: { 'calendarsEdit.moveEvent': recording({ ok: true, changesNotSaved: { reason: 'source-failed', outcomeUnknown: true } }) } })
    const view = mount()
    await openEdit(view)
    fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Dentist 2' } })
    await pickWork(view)
    save(view)
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
    expect(host.notices[0]?.message).toContain('may not have been saved')
  })

  it.each([
    ['not-organizer', 'Only the organiser of this event can move it.'],
    [
      'series-not-movable',
      'This repeating event cannot move to that calendar. Pick one of the same account.',
    ],
    ['recurring', 'This event repeats: it can only move as a whole series.'],
    ['not-found', 'The event no longer exists.'],
    ['brand-new-reason', 'The event could not be moved.'],
  ])('a %s refusal has its own sentence and keeps the form open', async (reason, text) => {
    useHub({ extra: { 'calendarsEdit.moveEvent': recording({ ok: false, reason }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    expect(await errorText(view)).toBe(text)
    expect(noForm(view)).toBe(false)
  })
})

describe('the answers that land after the form changed', () => {
  it('a call that rejects on the second round, after losses were accepted, closes the form with the neutral notice', async () => {
    let calls = 0
    useHub({
      extra: {
        'calendarsEdit.moveEvent': (input: unknown) => {
          moveCalls.push(input)
          calls += 1
          if (calls === 1) return { ok: false, reason: 'would-lose', losses: ['guests'] }
          throw new Error('not connected')
        },
      },
    })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
    expect(host.asked.length).toBe(1)
    expect(moveCalls).toHaveLength(2)
    expect(moveCalls[1]).toMatchObject({ accept: ['guests'] })
    expect(host.notices[0]?.message).toContain('could not be confirmed')
  })

  it.each([
    ['a rejection', true, 'could not be confirmed'],
    ['an unknown outcome', false, 'may have moved'],
  ])('%s after the form was cancelled still says so, and does not close a newer sheet', async (_name, rejects, text) => {
    let settle: () => void = () => undefined
    const answer = new Promise<unknown>((resolve, reject) => {
      settle = () => (rejects ? reject(new Error('not connected')) : resolve({ ok: false, reason: 'source-failed', outcomeUnknown: true }))
    })
    useHub({ extra: { 'calendarsEdit.moveEvent': (input: unknown) => (moveCalls.push(input), answer) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    fireEvent.click(view.getByText('Cancel'))
    await waitFor(() => expect(noForm(view)).toBe(true))
    await openEdit(view)
    settle()
    await waitFor(() => expect(host.notices.length).toBe(1), { timeout: 3000 })
    expect(host.notices[0]?.message).toContain(text)
    expect(noForm(view)).toBe(false)
  })
})

describe('the colour dot', () => {
  it('wears the app colour of the calendar shown, not the hub stamp', async () => {
    useHub({ calendars: [FAMILY, calendar('hub:work', 'Work', { color: '#cc3333', defaultColor: '#cc3333' })] })
    const view = mount()
    await openEdit(view)
    const dot = (): string | null => view.getByTestId('calendar-form-calendar').querySelector('[data-bg]')?.getAttribute('data-bg') ?? null
    const family = dot()
    expect(family).toMatch(/^token:/)
    await pickWork(view)
    const work = dot()
    expect(work).toMatch(/^token:/)
    expect(work).not.toBe(family)
  })
})

describe('a repeating event', () => {
  it('moves alone: scope series, no event', async () => {
    useHub({ event: weekly, extra: { 'calendarsEdit.moveEvent': recording({ ok: true }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    save(view)
    await waitFor(() => expect(noForm(view)).toBe(true))
    expect(moveCalls).toEqual([
      { calendarId: 'hub:family', eventId: 'e1', targetCalendarId: 'hub:work', scope: 'series' },
    ])
  })

  it('says it cannot move and change at once, and Save is off, instead of failing late', async () => {
    useHub({ event: weekly, extra: { 'calendarsEdit.moveEvent': recording({ ok: true }) } })
    const view = mount()
    await openEdit(view)
    await pickWork(view)
    fireEvent.change(view.getByTestId('calendar-form-title'), { target: { value: 'Dentist 2' } })
    expect(view.getByTestId('calendar-form-series-note').textContent).toContain(
      'cannot move and change at the same time',
    )
    expect(view.getByTestId('calendar-form-save').closest('[aria-disabled="true"]')).not.toBeNull()
    save(view)
    await later(30)
    expect(moveCalls.length).toBe(0)
  })
})

describe('back to everyone their own reminder, and another calendar, in one Save', () => {
  const answersOf = (settings: object): object => ({ settings: { remindersEnabled: true, followed: {}, allDayTime: { daysBefore: 0, minuteOfDay: 480 }, mute: null, destinationIds: [], ...settings }, destinationOptions: [], suggestedReminders: [] })
  const mountWithNotify = (): View => render(createElement(CalendarPrefsProvider, null, createElement(CalendarNotifyProvider, null, createElement(CalendarScreen))))

  it('is refused before anything is sent, and says what to do', async () => {
    useHub({
      event: { ...dentist, reminders: [{ minutesBefore: 15 }] },
      extra: { 'calendarsEdit.moveEvent': recording({ ok: true }), 'calendarNotifications.getMine': answersOf({}) },
    })
    const view = mountWithNotify()
    await openEdit(view)
    fireEvent.click(await view.findByTestId('calendar-form-reminder-reset'))
    await pickWork(view)
    expect(view.getByTestId('calendar-form-move-note').textContent).toBe(
      'An event cannot move and drop its own reminders at the same time. Move it first, then edit it.',
    )
    save(view)
    await later(30)
    expect(moveCalls).toEqual([])
    expect(noForm(view)).toBe(false)
  })

  it('the form knows from the notification settings that the reminders are muted', async () => {
    useHub({
      extra: { 'calendarNotifications.getMine': answersOf({ mute: { untilMs: null }, followed: { 'hub:family': { enabled: true, reminders: [{ minutesBefore: 60 }] } } }) },
    })
    const view = mountWithNotify()
    await openEdit(view)
    await waitFor(() => expect(view.getByTestId('calendar-form-reminder-note').textContent).toContain('Your reminders are muted.'))
  })
})
