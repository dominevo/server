import { describe, expect, expectTypeOf, it } from 'vitest'
import { CalendarEntrySchema } from '../capabilities/calendars.cap.js'
import {
  type CalendarInfo,
  CalendarInfoSchema,
  type CalendarReadBlockedReason,
} from '../capabilities/calendar-source.cap.js'

const BASE = { id: 'a:b', name: 'Work', source: 'addon', enabled: true, writes: [] }

describe('CalendarInfo.readBlocked (planning#1474)', () => {
  it('is absent when the events can be read', () => {
    expect(CalendarInfoSchema.parse(BASE).readBlocked).toBeUndefined()
  })

  it('carries the two known reasons', () => {
    for (const reason of ['sign-in-required', 'unreachable']) {
      expect(
        CalendarInfoSchema.parse({ ...BASE, readBlocked: { reason } }).readBlocked?.reason,
      ).toBe(reason)
    }
  })

  it('reads a reason it does not know as unreachable, and the rest of the list still parses', () => {
    const list = CalendarInfoSchema.array().parse([
      { ...BASE, readBlocked: { reason: 'quota-exceeded', detail: 'later' } },
      { ...BASE, id: 'a:c' },
    ])
    expect(list[0]?.readBlocked).toEqual({ reason: 'unreachable', detail: 'later' })
    expect(list[1]?.readBlocked).toBeUndefined()
  })

  it('keeps the closed union in the output type, on the aggregator row too', () => {
    expectTypeOf<CalendarReadBlockedReason>().toEqualTypeOf<'sign-in-required' | 'unreachable'>()
    expectTypeOf<NonNullable<CalendarInfo['readBlocked']>['reason']>().toEqualTypeOf<
      'sign-in-required' | 'unreachable'
    >()
    const listed = CalendarEntrySchema
    expect(
      listed.parse({
        ...BASE,
        defaultColor: '#112233',
        color: '#112233',
        visible: true,
        readBlocked: { reason: 'future-reason' },
      }).readBlocked?.reason,
    ).toBe('unreachable')
  })
})
