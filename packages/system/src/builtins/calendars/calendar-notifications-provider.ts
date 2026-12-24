/**
 * `calendar-notifications` (planning#1452): every person's own reminder rule. `getMine` and
 * `setMine` act on the caller only; `listAll` and `setFor` are the web admin's view of the same
 * rows. Nothing here sends anything: the reminder engine reads the rules.
 */
import {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  forbiddenError,
  type CalendarNotificationDestination,
  type CalendarNotificationsAnswer,
  type CalendarNotificationsPatch,
  type CalendarReminder,
  type CapCaller,
  type ICalendarNotificationsProvider,
  type IScopedLogger,
  type MyCalendarNotifications,
  type NotificationTargetsRead,
} from '@dominevo/types'
import type { CalendarNotifyStore } from './calendar-notify-store.js'

/** What a calendar followed for the first time starts with. */
export const SUGGESTED_CALENDAR_REMINDERS: readonly CalendarReminder[] = [{ minutesBefore: 30 }]

export interface CalendarUserName {
  readonly userId: string
  readonly label: string
  readonly isAdmin: boolean
}

export interface CalendarNotificationsDeps {
  readonly store: Pick<CalendarNotifyStore, 'load' | 'save' | 'listAll'>
  readonly logger: IScopedLogger
  readonly now: () => number
  /** Every notification target as it is NOW, with the holders that could not answer. */
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly users: () => Promise<readonly CalendarUserName[]>
  /** A rule changed: the reminder plan of that person is recomputed. */
  readonly onChanged: (userId: string) => void
}

/**
 * Whose destinations are being chosen, and by whom. A person picks only what they own, an
 * administrator anything. An administrator choosing FOR a person (`onBehalf`) may also give them
 * what belongs to nobody, never another person's own target: the reminder engine asks the same
 * question again when a reminder leaves, and what could not be chosen is not used.
 */
interface DestinationChooser {
  readonly ownerUserId: string
  readonly isAdmin: boolean
  readonly onBehalf?: boolean
}

/** The patch applied to a rule: an absent field is left, a `null` followed entry is removed. */
export function applyCalendarNotificationsPatch(
  current: MyCalendarNotifications,
  patch: CalendarNotificationsPatch,
): MyCalendarNotifications {
  const followed = { ...current.followed }
  for (const [calendarId, entry] of Object.entries(patch.followed ?? {})) {
    if (entry === null) delete followed[calendarId]
    else followed[calendarId] = entry
  }
  if (Object.keys(followed).length > CALENDAR_NOTIFICATIONS_FOLLOWED_MAX) {
    throw new Error(`a person follows at most ${CALENDAR_NOTIFICATIONS_FOLLOWED_MAX} calendars`)
  }
  return {
    remindersEnabled: patch.remindersEnabled ?? current.remindersEnabled,
    followed,
    allDayTime: patch.allDayTime ?? current.allDayTime,
    mute: patch.mute === undefined ? current.mute : patch.mute,
    destinationIds:
      patch.destinationIds === undefined ? current.destinationIds : [...patch.destinationIds],
  }
}

export function createCalendarNotificationsProvider(
  deps: CalendarNotificationsDeps,
): ICalendarNotificationsProvider {
  /**
   * What the chooser may pick, plus what the rule already holds (`held`) and belongs to nobody: an
   * administrator gave it to the person and the reminder engine uses it, so it is named, not
   * called unavailable. Another person's own target is not: the engine leaves it out.
   */
  function optionsFor(
    read: NotificationTargetsRead,
    chooser: DestinationChooser,
    held: readonly string[],
  ): CalendarNotificationDestination[] {
    return read.targets
      .filter(
        (target) =>
          chooser.isAdmin ||
          target.ownerUserId === chooser.ownerUserId ||
          (target.ownerUserId === undefined &&
            (chooser.onBehalf === true || held.includes(target.id))),
      )
      .map((target) => ({
        id: target.id,
        label: target.name,
        kind: target.kind,
        enabled: target.enabled,
      }))
  }

  /**
   * A destination NEWLY chosen must be one the chooser may pick. One already saved is kept as it
   * is: whether it still exists is decided when a reminder leaves, never by a save.
   */
  function checkDestinations(
    read: NotificationTargetsRead,
    chooser: DestinationChooser,
    current: readonly string[],
    next: readonly string[],
  ): void {
    const allowed = new Set(optionsFor(read, chooser, []).map((option) => option.id))
    for (const id of next) {
      if (current.includes(id) || allowed.has(id)) continue
      if (read.unreadable.length > 0) {
        throw new Error(
          'the notification targets cannot all be read right now; try again in a moment',
        )
      }
      deps.logger.info('calendar reminder destination refused', {
        meta: { targetId: id, byAdmin: chooser.isAdmin },
      })
      throw forbiddenError(`not a destination you may choose: ${id}`)
    }
  }

  async function answer(
    settings: MyCalendarNotifications,
    read: NotificationTargetsRead,
    chooser: DestinationChooser,
  ): Promise<CalendarNotificationsAnswer> {
    return {
      settings,
      destinationOptions: optionsFor(read, chooser, settings.destinationIds),
      destinationsComplete: read.unreadable.length === 0,
      suggestedReminders: [...SUGGESTED_CALENDAR_REMINDERS],
    }
  }

  async function change(
    userId: string,
    patch: CalendarNotificationsPatch,
    chooser: DestinationChooser,
  ): Promise<CalendarNotificationsAnswer> {
    const current = await deps.store.load(userId)
    const next = applyCalendarNotificationsPatch(current, patch)
    const read = await deps.targets()
    if (patch.destinationIds !== undefined) {
      checkDestinations(read, chooser, current.destinationIds, next.destinationIds)
    }
    await deps.store.save(userId, next, deps.now())
    deps.onChanged(userId)
    return answer(next, read, chooser)
  }

  const chooserOf = (caller: CapCaller): DestinationChooser => ({
    ownerUserId: caller.userId,
    isAdmin: caller.isAdmin,
  })

  return {
    getMine: async ({ caller }) =>
      answer(await deps.store.load(caller.userId), await deps.targets(), chooserOf(caller)),
    setMine: async ({ caller, ...patch }) => change(caller.userId, patch, chooserOf(caller)),
    listAll: async () => {
      const { rules, unreadable } = await deps.store.listAll()
      if (unreadable.length > 0) {
        deps.logger.warn('calendar reminder rules that cannot be read are left out of the list', {
          meta: { count: unreadable.length },
        })
      }
      const names = new Map((await deps.users()).map((user) => [user.userId, user.label]))
      return rules.map((rule) => ({
        userId: rule.userId,
        userName: names.get(rule.userId) ?? '',
        settings: rule.settings,
      }))
    },
    setFor: async ({ userId, ...patch }) => {
      const isAdmin = (await deps.users()).some((user) => user.userId === userId && user.isAdmin)
      return change(userId, patch, { ownerUserId: userId, isAdmin, onBehalf: true })
    },
  }
}
