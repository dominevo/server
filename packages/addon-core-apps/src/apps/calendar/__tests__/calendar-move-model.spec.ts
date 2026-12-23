/** Changing the calendar of an event: who it can move to, what travels with it, and the loop about losses. */
import { describe, expect, it, vi } from 'vitest'
import { stateFromEvent } from '../calendar-form-model.js'
import {
  fieldsChanged,
  isMoving,
  moveInput,
  moveTargets,
  negotiateMove,
  seriesMoveWithEdits,
} from '../calendar-move-model.js'
import type {
  CalendarEntry,
  CalendarEvent,
  CalendarMoveLoss,
  CalendarMoveResult,
} from '../calendar-types.js'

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

const wouldLose = (losses: readonly CalendarMoveLoss[]): CalendarMoveResult => ({
  ok: false,
  reason: 'would-lose',
  losses: [...losses],
})
const done: CalendarMoveResult = { ok: true }

describe('negotiateMove', () => {
  it('asks about the losses, then sends again with exactly those accepted', async () => {
    const send = vi
      .fn<(accept: readonly CalendarMoveLoss[]) => Promise<CalendarMoveResult>>()
      .mockResolvedValueOnce(wouldLose(['guests', 'reminders']))
      .mockResolvedValueOnce(done)
    const ask = vi.fn(() => Promise.resolve(true))
    expect((await negotiateMove(send, ask)).kind).toBe('done')
    expect(ask).toHaveBeenCalledWith(['guests', 'reminders'])
    expect(send.mock.calls.map(([accept]) => accept)).toEqual([[], ['guests', 'reminders']])
  })
  it('a loss that comes back new is asked again, and the first one stays accepted', async () => {
    const send = vi
      .fn<(accept: readonly CalendarMoveLoss[]) => Promise<CalendarMoveResult>>()
      .mockResolvedValueOnce(wouldLose(['guests']))
      .mockResolvedValueOnce(wouldLose(['colour']))
      .mockResolvedValueOnce(done)
    const ask = vi.fn(() => Promise.resolve(true))
    expect((await negotiateMove(send, ask)).kind).toBe('done')
    expect(ask.mock.calls).toEqual([[['guests']], [['colour']]])
    expect(send.mock.calls.at(-1)?.[0]).toEqual(['guests', 'colour'])
  })
  it('a loss this app does not know is asked and then accepted, never skipped', async () => {
    // A newer hub may name a loss this build has no word for; the wire value is passed on as it came.
    const unknown: CalendarMoveLoss[] = JSON.parse('["hologram"]')
    const send = vi
      .fn<(accept: readonly CalendarMoveLoss[]) => Promise<CalendarMoveResult>>()
      .mockResolvedValueOnce(wouldLose(unknown))
      .mockResolvedValueOnce(done)
    const ask = vi.fn(() => Promise.resolve(true))
    await negotiateMove(send, ask)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]?.[0]).toEqual(unknown)
  })
  it('declining writes nothing more: no second send', async () => {
    const send = vi.fn(() => Promise.resolve(wouldLose(['guests'])))
    expect((await negotiateMove(send, () => Promise.resolve(false))).kind).toBe('declined')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('an unknown outcome is returned as it is and never retried', async () => {
    const send = vi.fn(
      (): Promise<CalendarMoveResult> =>
        Promise.resolve({ ok: false, reason: 'source-unavailable', outcomeUnknown: true }),
    )
    const end = await negotiateMove(send, () => Promise.resolve(true))
    expect(end.kind).toBe('refused')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('a would-lose that names nothing new ends instead of looping', async () => {
    const send = vi.fn(() => Promise.resolve(wouldLose(['guests'])))
    const end = await negotiateMove(send, () => Promise.resolve(true))
    expect(end.kind).toBe('refused')
    expect(send).toHaveBeenCalledTimes(2)
  })
})
