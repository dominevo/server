import {
  createRecordsAccess,
  defaultCalendarNotifications,
  type CapCaller,
  type IScopedLogger,
  type NotificationTargetRef,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import {
  SUGGESTED_CALENDAR_REMINDERS,
  createCalendarNotificationsProvider,
} from '../calendar-notifications-provider.js'
import { CalendarNotifyStore, CalendarRuleUnreadableError } from '../calendar-notify-store.js'
import { calendarsRecordKinds } from '../record-kinds.js'

function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const HALL: NotificationTargetRef = {
  id: 't-hall',
  name: 'Hall tablet',
  kind: 'app',
  addonId: 'x',
  enabled: true,
}

const TARGETS: readonly NotificationTargetRef[] = [
  {
    id: 't-ann',
    name: "Ann's phone",
    kind: 'app',
    addonId: 'x',
    enabled: true,
    ownerUserId: 'ann',
  },
  {
    id: 't-bob',
    name: "Bob's phone",
    kind: 'app',
    addonId: 'x',
    enabled: true,
    ownerUserId: 'bob',
  },
  HALL,
]

const ann: CapCaller = { userId: 'ann', isAdmin: false }
const root: CapCaller = { userId: 'root', isAdmin: true }

async function world(
  unreadableTargets = false,
  targets: readonly NotificationTargetRef[] = TARGETS,
) {
  const records = makeRecordsWorld()
  await records.provider.init()
  const access = createRecordsAccess({
    owner: 'calendars',
    transport: records.transportFor('calendars'),
    secrets: null,
  })
  await access.declare(calendarsRecordKinds)
  const store = CalendarNotifyStore.of(access)
  const changed: string[] = []
  const provider = createCalendarNotificationsProvider({
    store,
    logger: quietLogger(),
    now: () => 1_000,
    targets: async () => ({
      targets,
      unreadable: unreadableTargets ? [{ addonId: 'y', error: 'down' }] : [],
    }),
    users: async () => [
      { userId: 'ann', label: 'Ann', isAdmin: false },
      { userId: 'bob', label: 'Bob', isAdmin: false },
      { userId: 'root', label: 'Root', isAdmin: true },
    ],
    onChanged: (userId) => changed.push(userId),
  })
  return { provider, store, access, changed }
}

describe('calendar-notifications: every person has their own rule', () => {
  it('a new person follows no calendar and is offered only their own targets', async () => {
    const { provider } = await world()
    const mine = await provider.getMine({ caller: ann })
    expect(mine.settings).toEqual(defaultCalendarNotifications())
    expect(mine.settings.followed).toEqual({})
    expect(mine.destinationOptions.map((o) => o.id)).toEqual(['t-ann'])
    expect(mine.suggestedReminders).toEqual(SUGGESTED_CALENDAR_REMINDERS)
  })

  it('an option says whether its target is switched on, and a switched off one stays in the list', async () => {
    const { provider } = await world(
      false,
      TARGETS.map((target) => (target.id === 't-hall' ? { ...target, enabled: false } : target)),
    )
    const mine = await provider.getMine({ caller: root })
    expect(mine.destinationOptions.map((o) => [o.id, o.enabled])).toEqual([
      ['t-ann', true],
      ['t-bob', true],
      ['t-hall', false],
    ])
  })

  it('every answer says whether all the target sources were read', async () => {
    const whole = await world()
    expect((await whole.provider.getMine({ caller: ann })).destinationsComplete).toBe(true)
    const partial = await world(true, [])
    const mine = await partial.provider.getMine({ caller: ann })
    expect(mine.destinationOptions).toEqual([])
    expect(mine.destinationsComplete).toBe(false)
    const saved = await partial.provider.setMine({ caller: ann, remindersEnabled: true })
    expect(saved.destinationsComplete).toBe(false)
    const set = await partial.provider.setFor({ userId: 'ann', remindersEnabled: true })
    expect(set.destinationsComplete).toBe(false)
  })

  it('an administrator is offered the other targets too', async () => {
    const { provider } = await world()
    const mine = await provider.getMine({ caller: root })
    expect(mine.destinationOptions.map((o) => o.id)).toEqual(['t-ann', 't-bob', 't-hall'])
  })

  it('followed merges by key, null removes a key, and nobody else is touched', async () => {
    const { provider, changed } = await world()
    await provider.setMine({
      caller: { userId: 'bob', isAdmin: false },
      followed: { 'g:work': { enabled: true, reminders: [{ minutesBefore: 5 }] } },
    })
    await provider.setMine({
      caller: ann,
      followed: {
        'g:home': { enabled: true, reminders: [{ minutesBefore: 30 }] },
        'g:work': { enabled: false, reminders: [] },
      },
    })
    const next = await provider.setMine({
      caller: ann,
      followed: { 'g:work': null, 'g:school': { enabled: true, reminders: [] } },
      remindersEnabled: false,
    })
    expect(next.settings.followed).toEqual({
      'g:home': { enabled: true, reminders: [{ minutesBefore: 30 }] },
      'g:school': { enabled: true, reminders: [] },
    })
    expect(next.settings.remindersEnabled).toBe(false)
    const bob = await provider.getMine({ caller: { userId: 'bob', isAdmin: false } })
    expect(bob.settings.followed).toEqual({
      'g:work': { enabled: true, reminders: [{ minutesBefore: 5 }] },
    })
    expect(bob.settings.remindersEnabled).toBe(true)
    expect(changed).toEqual(['bob', 'ann', 'ann'])
  })

  it('mute: null is not muted, { untilMs: null } is until switched back on', async () => {
    const { provider } = await world()
    const muted = await provider.setMine({ caller: ann, mute: { untilMs: null } })
    expect(muted.settings.mute).toEqual({ untilMs: null })
    const kept = await provider.setMine({ caller: ann, remindersEnabled: true })
    expect(kept.settings.mute).toEqual({ untilMs: null })
    const back = await provider.setMine({ caller: ann, mute: null })
    expect(back.settings.mute).toBeNull()
  })

  it('a regular person may save only a target they own; the rule is left as it was', async () => {
    const { provider } = await world()
    await provider.setMine({ caller: ann, destinationIds: ['t-ann'] })
    await expect(provider.setMine({ caller: ann, destinationIds: ['t-bob'] })).rejects.toThrow(
      /forbidden/,
    )
    await expect(provider.setMine({ caller: ann, destinationIds: ['t-hall'] })).rejects.toThrow(
      /forbidden/,
    )
    expect((await provider.getMine({ caller: ann })).settings.destinationIds).toEqual(['t-ann'])
  })

  it('a target that cannot be checked is not called forbidden', async () => {
    const { provider } = await world(true)
    await expect(provider.setMine({ caller: ann, destinationIds: ['t-gone'] })).rejects.toThrow(
      /cannot all be read/,
    )
  })

  it('an administrator sets another person rule, with a target of nobody, and the list names the person', async () => {
    const { provider } = await world()
    const set = await provider.setFor({
      userId: 'ann',
      destinationIds: ['t-hall'],
      followed: { 'g:home': { enabled: true, reminders: [] } },
    })
    expect(set.settings.destinationIds).toEqual(['t-hall'])
    // Ann keeps the destination an administrator chose for her when she saves something else.
    const kept = await provider.setMine({ caller: ann, destinationIds: ['t-hall', 't-ann'] })
    expect(kept.settings.destinationIds).toEqual(['t-hall', 't-ann'])
    expect(await provider.listAll({})).toEqual([
      { userId: 'ann', userName: 'Ann', settings: kept.settings },
    ])
  })

  it("an administrator cannot give a person somebody else's own target: it would not be used when a reminder leaves", async () => {
    const { provider } = await world()
    await expect(provider.setFor({ userId: 'ann', destinationIds: ['t-bob'] })).rejects.toThrow(
      /forbidden/,
    )
    const own = await provider.setFor({ userId: 'ann', destinationIds: ['t-ann', 't-hall'] })
    expect(own.settings.destinationIds).toEqual(['t-ann', 't-hall'])
    expect(own.destinationOptions.map((o) => o.id)).toEqual(['t-ann', 't-hall'])
    // A person who is an administrator may use any target, so any may be chosen for them.
    const root = await provider.setFor({ userId: 'root', destinationIds: ['t-bob'] })
    expect(root.settings.destinationIds).toEqual(['t-bob'])
  })

  it('a target of nobody that was chosen for a person is named in their own answer, and no other is offered', async () => {
    const hall = { ...HALL, enabled: false }
    const lobby = { ...HALL, id: 't-lobby', name: 'Lobby tablet' }
    const { provider } = await world(false, [
      ...TARGETS.filter((t) => t.id !== hall.id),
      hall,
      lobby,
    ])
    await provider.setFor({ userId: 'ann', destinationIds: ['t-hall'] })
    const mine = await provider.getMine({ caller: ann })
    expect(mine.destinationOptions).toEqual([
      { id: 't-ann', label: "Ann's phone", kind: 'app', enabled: true },
      { id: 't-hall', label: 'Hall tablet', kind: 'app', enabled: false },
    ])
    // It stays when she changes the rest, and once she lets it go it is not hers to choose again.
    const added = await provider.setMine({ caller: ann, destinationIds: ['t-hall', 't-ann'] })
    expect(added.destinationOptions.map((o) => o.id)).toEqual(['t-ann', 't-hall'])
    const removed = await provider.setMine({ caller: ann, destinationIds: ['t-ann'] })
    expect(removed.destinationOptions.map((o) => o.id)).toEqual(['t-ann'])
    await expect(provider.setMine({ caller: ann, destinationIds: ['t-hall'] })).rejects.toThrow(
      /forbidden/,
    )
  })

  it("somebody else's own target left in a rule is not named: a reminder would not use it", async () => {
    const { provider, store } = await world()
    await store.save('ann', { ...defaultCalendarNotifications(), destinationIds: ['t-bob'] }, 1)
    const mine = await provider.getMine({ caller: ann })
    expect(mine.settings.destinationIds).toEqual(['t-bob'])
    expect(mine.destinationOptions.map((o) => o.id)).toEqual(['t-ann'])
  })

  it('a stored row that is not a rule is never read as "follows nothing"', async () => {
    const { provider, store, access } = await world()
    await provider.setMine({
      caller: ann,
      followed: { 'g:home': { enabled: true, reminders: [] } },
    })
    const kind = access.kind(calendarsRecordKinds['notify-user'])
    await kind.patch('ann', { allDayTime: { daysBefore: 99, minuteOfDay: 0 } })
    await expect(store.load('ann')).rejects.toBeInstanceOf(CalendarRuleUnreadableError)
    expect(await store.listAll()).toEqual({ rules: [], unreadable: ['ann'] })
    await expect(provider.getMine({ caller: ann })).rejects.toBeInstanceOf(
      CalendarRuleUnreadableError,
    )
  })
})
