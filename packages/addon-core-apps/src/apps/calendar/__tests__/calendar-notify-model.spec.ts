/** The Notifications page's model: what a row reads, and the one change each control sends to the hub. */
import { describe, expect, it } from 'vitest'
import {
  REMINDERS_MAX,
  addReminder,
  addReminderPatch,
  allDayTimeText,
  calendarSummary,
  destinationsPatch,
  destinationsShown,
  nothingSentOf,
  followPatch,
  muteChoices,
  mutePatch,
  muteText,
  reminderChoices,
  reminderLabel,
  reminderPauseOf,
  remindersSummary,
  removeReminder,
  removeReminderPatch,
} from '../calendar-notify-model.js'
import type { AppRuleKnownTarget, MyCalendarNotifications } from '../calendar-types.js'
import { englishText } from './host-stubs/english-text.js'

const t = englishText()
const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime()
const minutes = (...values: number[]): { minutesBefore: number }[] => values.map((minutesBefore) => ({ minutesBefore }))

const SETTINGS: MyCalendarNotifications = {
  remindersEnabled: true,
  followed: {
    family: { enabled: true, reminders: minutes(1440, 60) },
    work: { enabled: false, reminders: minutes(15) },
    birthdays: { enabled: true, reminders: [] },
  },
  allDayTime: { daysBefore: 1, minuteOfDay: 1140 },
  mute: null,
  destinationIds: [],
}

describe('a reminder as text', () => {
  it('names the largest whole unit, singular and plural', () => {
    expect(reminderLabel(1440, t)).toBe('1 day before')
    expect(reminderLabel(60, t)).toBe('1 hour before')
    expect(reminderLabel(30, t)).toBe('30 minutes before')
    expect(reminderLabel(2880, t)).toBe('2 days before')
    expect(reminderLabel(10080, t)).toBe('1 week before')
    expect(reminderLabel(90, t)).toBe('90 minutes before')
    expect(reminderLabel(0, t)).toBe('At the start')
  })
  it('sums a list up in one line, longest notice first', () => {
    expect(remindersSummary(minutes(60, 1440), t)).toBe('1 day and 1 hour before')
    expect(remindersSummary(minutes(60), t)).toBe('1 hour before')
    expect(remindersSummary(minutes(10, 1440, 60), t)).toBe('1 day, 1 hour and 10 minutes before')
    expect(remindersSummary(minutes(0, 60), t)).toBe('1 hour before and at the start')
    expect(remindersSummary(minutes(0), t)).toBe('At the start')
  })
})

describe('what a calendar row says', () => {
  it('a followed calendar reads its reminders', () => {
    expect(calendarSummary(SETTINGS.followed['family'], t)).toBe('1 day and 1 hour before')
  })
  it('a followed calendar with no timed reminder reads "only all-day events"', () => {
    expect(calendarSummary(SETTINGS.followed['birthdays'], t)).toBe('All-day events only')
  })
  it('a calendar never followed, and one switched off, read "does not notify me"', () => {
    expect(calendarSummary(undefined, t)).toBe('Does not notify me')
    expect(calendarSummary(SETTINGS.followed['work'], t)).toBe('Does not notify me')
  })
})

describe('following a calendar', () => {
  const suggested = minutes(30)
  it('the first follow starts from the reminders the hub suggests', () => {
    expect(followPatch(SETTINGS, 'waste', true, suggested)).toEqual({ followed: { waste: { enabled: true, reminders: suggested } } })
  })
  it('switching off keeps the reminders, and switching back on brings them back', () => {
    expect(followPatch(SETTINGS, 'family', false, suggested)).toEqual({ followed: { family: { enabled: false, reminders: minutes(1440, 60) } } })
    expect(followPatch(SETTINGS, 'work', true, suggested)).toEqual({ followed: { work: { enabled: true, reminders: minutes(15) } } })
  })
  it('sends nothing when the switch already says so', () => {
    expect(followPatch(SETTINGS, 'waste', false, suggested)).toBeNull()
    expect(followPatch(SETTINGS, 'family', true, suggested)).toBeNull()
  })
  it('names only the calendar that changed', () => {
    expect(Object.keys(followPatch(SETTINGS, 'family', false, suggested) ?? {})).toEqual(['followed'])
  })
})

describe('the reminders of one calendar', () => {
  it('adds in order of notice, without doubles, up to the limit', () => {
    expect(addReminder(minutes(60), 1440)).toEqual(minutes(1440, 60))
    expect(addReminder(minutes(60), 60)).toEqual(minutes(60))
    const full = minutes(10080, 1440, 120, 60, 30)
    expect(full).toHaveLength(REMINDERS_MAX)
    expect(addReminder(full, 5)).toEqual(full)
  })
  it('removes one', () => {
    expect(removeReminder(minutes(1440, 60), 1440)).toEqual(minutes(60))
  })
  it('offers the notices not yet in the list, and none once it is full', () => {
    const offered = reminderChoices(minutes(1440, 60))
    expect(offered).not.toContain(60)
    expect(offered).not.toContain(1440)
    expect(offered).toContain(30)
    expect(reminderChoices(minutes(10080, 1440, 120, 60, 30))).toEqual([])
  })
  it('a change keeps whether the calendar is switched on', () => {
    expect(addReminderPatch(SETTINGS, 'work', 5)).toEqual({ followed: { work: { enabled: false, reminders: minutes(15, 5) } } })
    expect(removeReminderPatch(SETTINGS, 'family', 60)).toEqual({ followed: { family: { enabled: true, reminders: minutes(1440) } } })
    expect(addReminderPatch(SETTINGS, 'work', 15)).toBeNull()
  })
  it('a calendar never followed has no reminders to change', () => {
    expect(addReminderPatch(SETTINGS, 'waste', 5)).toBeNull()
  })
})

describe('the time of an all-day reminder', () => {
  it('reads the evening before, the day before, the same day, and days ahead', () => {
    expect(allDayTimeText({ daysBefore: 1, minuteOfDay: 1140 }, 'en-GB', t)).toBe('Evening before, 19:00')
    expect(allDayTimeText({ daysBefore: 1, minuteOfDay: 480 }, 'en-GB', t)).toBe('Day before, 08:00')
    expect(allDayTimeText({ daysBefore: 0, minuteOfDay: 450 }, 'en-GB', t)).toBe('Same day, 07:30')
    expect(allDayTimeText({ daysBefore: 3, minuteOfDay: 1140 }, 'en-GB', t)).toBe('3 days before, 19:00')
  })
})

describe('mute', () => {
  const now = local(2026, 12, 24, 10)
  it('reads no, until a time today, until another day, and until switched back on', () => {
    expect(muteText(null, now, 'en-GB', t)).toBe('No')
    expect(muteText({ untilMs: local(2026, 12, 24, 11) }, now, 'en-GB', t)).toBe('Until 11:00')
    expect(muteText({ untilMs: local(2026, 12, 25, 8) }, now, 'en-GB', t)).toBe('Until Fri 25 Dec, 08:00')
    expect(muteText({ untilMs: null }, now, 'en-GB', t)).toBe('Until I turn it back on')
  })
  it('a mute whose time has passed is no mute', () => {
    expect(muteText({ untilMs: now - 1 }, now, 'en-GB', t)).toBe('No')
    expect(muteChoices({ untilMs: now - 1 }, now)).not.toContain('off')
  })
  it('offers to switch it off only while it is on', () => {
    expect(muteChoices(null, now)).toEqual(['hour', 'tomorrow', 'open'])
    expect(muteChoices({ untilMs: null }, now)).toEqual(['off', 'hour', 'tomorrow', 'open'])
  })
  it('sends the mute alone', () => {
    expect(mutePatch('hour', now)).toEqual({ mute: { untilMs: now + 3_600_000 } })
    expect(mutePatch('tomorrow', now)).toEqual({ mute: { untilMs: local(2026, 12, 25, 8) } })
    expect(mutePatch('open', now)).toEqual({ mute: { untilMs: null } })
    expect(mutePatch('off', now)).toEqual({ mute: null })
  })
})

describe('where reminders go', () => {
  const phone = { id: 'phone', label: "Alice's phone", kindId: 'push' }
  const tablet = { id: 'tablet', label: 'Tablet', kindId: 'push' }
  const options = [phone, tablet]
  const on = (id: string, label = id): AppRuleKnownTarget => ({ id, label, enabled: true })
  const off = (id: string, label = id): AppRuleKnownTarget => ({ id, label, enabled: false })
  const held = (...destinationIds: string[]): MyCalendarNotifications => ({ ...SETTINGS, destinationIds })
  it('no choice is nobody', () => {
    expect(destinationsShown([], [], options)).toEqual([])
  })
  it('says of each chosen device whether it is on, off, gone, or not known', () => {
    const ids = ['phone', 'hall', 'gone']
    expect(destinationsShown(ids, [off('phone', "Alice's phone"), on('hall', 'Hall tablet')], options)).toEqual([
      { id: 'phone', label: "Alice's phone", state: 'off' },
      { id: 'hall', label: 'Hall tablet', state: 'on' },
      { id: 'gone', label: null, state: 'gone' },
    ])
    // Nothing known: no state for any, not even for one that is offered. The name of that one is no claim.
    expect(destinationsShown(['phone', 'other'], null, options)).toEqual([
      { id: 'phone', label: "Alice's phone", state: 'unread' },
      { id: 'other', label: null, state: 'unread' },
    ])
  })
  it('says why nothing is sent, only while reminders are on', () => {
    expect(nothingSentOf(held(), [], options)).toBe('none-chosen')
    expect(nothingSentOf(held('gone'), [], options)).toBe('all-unavailable')
    expect(nothingSentOf(held('gone'), [], [])).toBe('no-device')
    expect(nothingSentOf(held(), [], [])).toBe('no-device')
    expect(nothingSentOf(held('gone', 'phone'), [on('phone')], options)).toBeNull()
    expect(nothingSentOf({ ...held(), remindersEnabled: false }, [], options)).toBeNull()
    expect(nothingSentOf({ ...held('gone'), remindersEnabled: false }, [], options)).toBeNull()
  })
  it('a chosen device that is switched off is not one that receives', () => {
    expect(nothingSentOf(held('phone'), [off('phone')], options)).toBe('all-unavailable')
    expect(nothingSentOf(held('phone', 'gone'), [off('phone')], options)).toBe('all-unavailable')
    expect(nothingSentOf(held('phone', 'tablet'), [off('phone'), on('tablet')], options)).toBeNull()
    // The only device there is, switched off: it is not "you have none".
    expect(nothingSentOf(held('hall'), [off('hall')], [])).toBe('all-unavailable')
  })
  it('one an administrator gave receives, although it is not offered', () => {
    expect(nothingSentOf(held('hall'), [on('hall')], options)).toBeNull()
    expect(nothingSentOf(held('hall'), [on('hall')], [])).toBeNull()
  })
  it('claims nothing of devices it does not know; none chosen is nobody whatever is known', () => {
    expect(nothingSentOf(held('phone'), null, null)).toBeNull()
    expect(nothingSentOf(held('phone'), null, [{ ...phone, enabled: false }])).toBeNull()
    // The options may be incomplete: one they leave out is not gone.
    expect(nothingSentOf(held('away'), null, options)).toBeNull()
    expect(destinationsShown(['away'], null, options)).toEqual([{ id: 'away', label: null, state: 'unread' }])
    expect(nothingSentOf(held('phone'), [off('phone')], null)).toBe('all-unavailable')
    expect(nothingSentOf(held('gone'), [], null)).toBe('all-unavailable')
    expect(nothingSentOf(held(), null, null)).toBe('none-chosen-none-listed')
    expect(nothingSentOf(held(), null, options)).toBe('none-chosen')
    expect(nothingSentOf({ ...held(), remindersEnabled: false }, null, null)).toBeNull()
  })
  it('sends what was ticked and unticked, applied to the choice the hub holds now', () => {
    expect(destinationsPatch(held('phone', 'gone'), ['phone', 'gone'], ['phone', 'gone', 'tablet'])).toEqual({ destinationIds: ['phone', 'gone', 'tablet'] })
    expect(destinationsPatch(held('phone', 'other'), ['phone'], ['phone', 'tablet'])).toEqual({ destinationIds: ['phone', 'other', 'tablet'] })
    expect(destinationsPatch(held('phone'), ['phone'], ['phone'])).toBeNull()
  })
  it('an empty choice is a choice like any other: it takes away only what was unticked', () => {
    expect(destinationsPatch(held('phone'), ['phone'], [])).toEqual({ destinationIds: [] })
    expect(destinationsPatch(held('phone', 'other'), ['phone'], [])).toEqual({ destinationIds: ['other'] })
    expect(destinationsPatch(held('tablet'), [], ['phone'])).toEqual({ destinationIds: ['tablet', 'phone'] })
    // Taken away elsewhere meanwhile: it does not come back because it was still ticked here.
    expect(destinationsPatch(held('phone'), ['phone', 'tablet'], ['tablet'])).toEqual({ destinationIds: [] })
    expect(destinationsPatch(held(), ['phone'], ['phone', 'tablet'])).toEqual({ destinationIds: ['tablet'] })
    expect(destinationsPatch(held(), ['phone'], [])).toBeNull()
  })
})

describe('why no reminder arrives', () => {
  it('the switch, then a mute that still holds', () => {
    expect(reminderPauseOf(SETTINGS, 1_000)).toBeNull()
    expect(reminderPauseOf({ ...SETTINGS, remindersEnabled: false, mute: { untilMs: null } }, 1_000)).toBe('off')
    expect(reminderPauseOf({ ...SETTINGS, mute: { untilMs: null } }, 1_000)).toBe('muted')
    expect(reminderPauseOf({ ...SETTINGS, mute: { untilMs: 500 } }, 1_000)).toBeNull()
  })
})
