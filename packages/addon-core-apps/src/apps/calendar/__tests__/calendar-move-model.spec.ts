/** Changing the calendar of an event: who it can move to, what travels with it, and the loop about losses. */
import { describe, expect, it, vi } from 'vitest'
import { stateFromEvent } from '../calendar-form-model.js'
import {
  MAX_ROUNDS,
  fieldsChanged,
  isMoving,
  moveConflictKey,
  moveInput,
  moveTargets,
  negotiateMove,
  seriesMoveWithEdits,
} from '../calendar-move-model.js'
import type { CalendarEntry, CalendarEvent, MoveAnswer } from '../calendar-types.js'

const calendar = (id: string, over: Partial<CalendarEntry> = {}): CalendarEntry => ({
  id,
  name: id,
  source: 'addon',
  enabled: true,
  writes: ['create', 'update', 'delete'],
  color: '#336699',
  defaultColor: '#336699',
  visible: true,
  instanceId: 'acct-a',
  ...over,
})
const FAMILY = calendar('hub:family')
const WORK = calendar('hub:work')
const OTHER_ACCOUNT = calendar('hub:other', { instanceId: 'acct-b' })
const DENTIST: CalendarEvent = {
  id: 'e1',
  calendarId: 'hub:family',
  title: 'Dentist',
  startMs: 1_700_000_000_000,
  endMs: 1_700_003_600_000,
}
const SERIES: CalendarEvent = { ...DENTIST, seriesId: 's1' }

describe('moveTargets', () => {
  it('lists the other calendars that accept new events, never the one the event is in', () => {
    const readOnly = calendar('hub:ro', { writes: [] })
    const hidden = calendar('hub:hidden', { visible: false })
    expect(
      moveTargets([FAMILY, WORK, readOnly, hidden, OTHER_ACCOUNT], FAMILY, DENTIST).map(
        (c) => c.id,
      ),
    ).toEqual(['hub:work', 'hub:other'])
  })
  it('offers nothing when the source does not list delete: the move removes the event from it', () => {
    expect(
      moveTargets(
        [FAMILY, WORK],
        calendar('hub:family', { writes: ['create', 'update'] }),
        DENTIST,
      ),
    ).toEqual([])
  })
  it('offers nothing when there is no destination', () => {
    expect(moveTargets([FAMILY], FAMILY, DENTIST)).toEqual([])
  })
  it('a series only moves inside its own account', () => {
    expect(moveTargets([FAMILY, WORK, OTHER_ACCOUNT], FAMILY, SERIES).map((c) => c.id)).toEqual([
      'hub:work',
    ])
  })
  it('a series whose calendar names no account moves nowhere', () => {
    expect(
      moveTargets(
        [
          calendar('hub:family', { instanceId: undefined }),
          calendar('hub:work', { instanceId: undefined }),
        ],
        calendar('hub:family', { instanceId: undefined }),
        SERIES,
      ),
    ).toEqual([])
  })
})

describe('what travels with a move', () => {
  const initial = stateFromEvent(DENTIST)
  const moved = { ...initial, calendarId: 'hub:work' }
  it('a pure calendar change is a move with no field changes', () => {
    expect(isMoving(initial, moved)).toBe(true)
    expect(fieldsChanged(initial, moved)).toBe(false)
    expect(moveInput(DENTIST, initial, moved, [])).toEqual({
      calendarId: 'hub:family',
      eventId: 'e1',
      targetCalendarId: 'hub:work',
    })
  })
  it('a single event carries its field changes with the move', () => {
    const edited = { ...moved, title: 'Dentist 2' }
    expect(moveInput(DENTIST, initial, edited, ['guests'])).toMatchObject({
      targetCalendarId: 'hub:work',
      accept: ['guests'],
      event: { title: 'Dentist 2' },
    })
  })
  it('a series moves with scope series and no event, and edits alongside are flagged', () => {
    expect(moveInput(SERIES, initial, moved, [])).toEqual({
      calendarId: 'hub:family',
      eventId: 'e1',
      targetCalendarId: 'hub:work',
      scope: 'series',
    })
    expect(seriesMoveWithEdits(true, initial, moved)).toBe(false)
    expect(seriesMoveWithEdits(true, initial, { ...moved, notes: 'x' })).toBe(true)
    expect(seriesMoveWithEdits(true, initial, { ...initial, notes: 'x' })).toBe(false)
    expect(seriesMoveWithEdits(false, initial, { ...moved, notes: 'x' })).toBe(false)
  })
})

const wouldLose = (losses: readonly string[]): MoveAnswer => ({ ok: false, reason: 'would-lose', losses })
const done: MoveAnswer = { ok: true }
const yes = (): Promise<boolean> => Promise.resolve(true)
const always = (): boolean => true

function steps(answers: readonly MoveAnswer[], ask: (losses: readonly string[]) => Promise<boolean> = yes, current: () => boolean = always) {
  const send = vi.fn((_accept: readonly string[]): Promise<MoveAnswer> => Promise.resolve(answers[Math.min(send.mock.calls.length - 1, answers.length - 1)] ?? done))
  return { send, ask: vi.fn(ask), current }
}

describe('negotiateMove', () => {
  it('asks about the losses, then sends again with exactly those accepted', async () => {
    const s = steps([wouldLose(['guests', 'reminders']), done])
    expect((await negotiateMove(s)).kind).toBe('done')
    expect(s.ask).toHaveBeenCalledWith(['guests', 'reminders'])
    expect(s.send.mock.calls.map(([accept]) => accept)).toEqual([[], ['guests', 'reminders']])
  })
  it('a loss that comes back new is asked again, and the first one stays accepted', async () => {
    const s = steps([wouldLose(['guests']), wouldLose(['colour']), done])
    expect((await negotiateMove(s)).kind).toBe('done')
    expect(s.ask.mock.calls).toEqual([[['guests']], [['colour']]])
    expect(s.send.mock.calls.at(-1)?.[0]).toEqual(['guests', 'colour'])
  })
  it('a loss this app does not know is asked and then accepted, never skipped', async () => {
    const s = steps([wouldLose(['hologram']), done])
    await negotiateMove(s)
    expect(s.ask).toHaveBeenCalledTimes(1)
    expect(s.send.mock.calls[1]?.[0]).toEqual(['hologram'])
  })
  it('declining writes nothing more: no second send', async () => {
    const s = steps([wouldLose(['guests'])], () => Promise.resolve(false))
    expect((await negotiateMove(s)).kind).toBe('declined')
    expect(s.send).toHaveBeenCalledTimes(1)
  })
  it('an unknown outcome is returned as it is and never retried', async () => {
    const s = steps([{ ok: false, reason: 'source-unavailable', outcomeUnknown: true }])
    expect((await negotiateMove(s)).kind).toBe('refused')
    expect(s.send).toHaveBeenCalledTimes(1)
  })
  it('a would-lose that names nothing new ends instead of looping', async () => {
    const s = steps([wouldLose(['guests'])])
    expect((await negotiateMove(s)).kind).toBe('refused')
    expect(s.send).toHaveBeenCalledTimes(2)
  })
  it('a form that is gone before the question gets no question and no resend', async () => {
    const s = steps([wouldLose(['guests']), done], yes, () => false)
    expect((await negotiateMove(s)).kind).toBe('abandoned')
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.send).toHaveBeenCalledTimes(1)
  })
  it('a form that is gone while the question is open gets no resend', async () => {
    let open = true
    const s = steps([wouldLose(['guests']), done], () => ((open = false), Promise.resolve(true)), () => open)
    expect((await negotiateMove(s)).kind).toBe('abandoned')
    expect(s.send).toHaveBeenCalledTimes(1)
  })
  it('a hub that always names a new loss is cut at the round limit, not declined', async () => {
    let n = 0
    const send = vi.fn((): Promise<MoveAnswer> => Promise.resolve(wouldLose([`loss-${(n += 1)}`])))
    expect((await negotiateMove({ send, ask: yes, current: always })).kind).toBe('gave-up')
    expect(send).toHaveBeenCalledTimes(MAX_ROUNDS)
  })
})

describe('moveConflictKey', () => {
  const own = stateFromEvent({ ...DENTIST, reminders: [{ minutesBefore: 15 }] })
  const moved = { ...own, calendarId: 'hub:work' }
  const RESET = 'v2.calendarApp.move.reminderReset'
  it('refuses a move that takes the event own reminders away', () => {
    expect(moveConflictKey(false, own, { ...moved, reminders: null })).toBe(RESET)
    expect(moveConflictKey(false, own, { ...moved, allDay: true })).toBe(RESET)
  })
  it('refuses a move that gives up the all-day switch', () => {
    const off = stateFromEvent({ ...DENTIST, allDay: true, allDayReminder: false })
    expect(moveConflictKey(false, off, { ...off, calendarId: 'hub:work', allDayReminder: null })).toBe(RESET)
  })
  it('lets the same reset through without a move, and a move with a list or none removed', () => {
    expect(moveConflictKey(false, own, { ...own, reminders: null })).toBeNull()
    expect(moveConflictKey(false, own, { ...moved, reminders: [] })).toBeNull()
    expect(moveConflictKey(false, own, moved)).toBeNull()
  })
  it('a series says its own reason first', () => {
    expect(moveConflictKey(true, own, { ...moved, reminders: null })).toBe('v2.calendarApp.move.seriesEdits')
  })
})
