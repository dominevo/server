/**
 * The calendars' `notification-source` provider (planning#1504, D1244): the digests, and every
 * person's one reminder rule. The front door decides who may ask; what is checked here is that a
 * rule is the named owner's, that its settings can be used, and that nobody saved in between.
 */
import {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  defaultCalendarNotifications,
  MyCalendarNotificationsSchema,
  type INotificationSourceProvider,
  type IScopedLogger,
  type Locale,
  type RuleChangeResult,
  type RuleIssue,
  type SaveSourceRuleInput,
  type SourceRule,
} from '@dominevo/types'
import type { z } from 'zod'
import type { CalendarNotifyStore, StoredCalendarRule } from './calendar-notify-store.js'
import { isMuted } from './calendar-reminder-plan.js'
import {
  digestKind,
  digestSummary,
  REMINDERS_KIND_ID,
  remindersConfigOf,
  remindersKind,
  remindersSummary,
} from './calendar-rule-kinds.js'
import { calendarText } from './calendar-texts.js'
import { DIGEST_KIND_ID, DigestConfigSchema, type DigestRule } from './digest/digest-rule.js'
import type { DigestStore } from './digest/digest-store.js'

const REMINDERS_ID_PREFIX = 'reminders:'
const NOT_FOUND: RuleChangeResult = { status: 'not-found' }

export interface CalendarRuleSourceDeps {
  readonly reminders: Pick<CalendarNotifyStore, 'read' | 'change' | 'remove' | 'listAll'>
  readonly digests: DigestStore
  /** The calendars a form offers, as far as the sources answer in time. */
  readonly calendars: () => Promise<readonly { readonly id: string; readonly name: string }[]>
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly newId: () => string
  /** A reminder rule changed: the plan of due reminders is computed again. */
  readonly onRemindersChanged: () => void
}

export function remindersRuleId(userId: string): string {
  return `${REMINDERS_ID_PREFIX}${userId}`
}

function userOfRemindersId(id: string): string | null {
  return id.startsWith(REMINDERS_ID_PREFIX) ? id.slice(REMINDERS_ID_PREFIX.length) : null
}

function invalid(error: z.ZodError): RuleChangeResult {
  const issues: RuleIssue[] = error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }))
  return { status: 'invalid', issues }
}

export function createCalendarRuleSource(
  deps: CalendarRuleSourceDeps,
): INotificationSourceProvider {
  const { digests, reminders, logger } = deps

  function digestView(rule: DigestRule, locale: Locale): SourceRule {
    const parsed = DigestConfigSchema.safeParse(rule.config)
    return {
      id: rule.id,
      kindId: DIGEST_KIND_ID,
      name: rule.name,
      enabled: rule.enabled,
      ownerUserId: rule.ownerUserId,
      config: { ...rule.config },
      rev: rule.rev,
      targetIds: parsed.success ? [...parsed.data.targetIds] : [],
      ...(parsed.success ? { summary: digestSummary(locale, parsed.data) } : {}),
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    }
  }

  function remindersView(rule: StoredCalendarRule, locale: Locale): SourceRule {
    const { settings, userId, rev } = rule
    return {
      id: remindersRuleId(userId),
      kindId: REMINDERS_KIND_ID,
      name: calendarText(locale, 'reminders.label'),
      enabled: settings.remindersEnabled,
      ownerUserId: userId,
      config: { ...remindersConfigOf(settings) },
      rev,
      targetIds: [...settings.destinationIds],
      summary: remindersSummary(locale, settings, isMuted(settings, deps.now())),
      createdAt: rev,
      updatedAt: rev,
    }
  }

  async function digestsOf(ownerUserId: string | undefined): Promise<readonly DigestRule[]> {
    const { rules, unreadable } = await digests.list()
    if (unreadable.length > 0) {
      logger.warn('calendar digests that cannot be read are left out of the list', {
        meta: { ruleIds: [...unreadable] },
      })
    }
    return ownerUserId === undefined
      ? rules
      : rules.filter((rule) => rule.ownerUserId === ownerUserId)
  }

  async function remindersOf(
    ownerUserId: string | undefined,
  ): Promise<readonly StoredCalendarRule[]> {
    if (ownerUserId !== undefined) return [await reminders.read(ownerUserId)]
    const { rules, unreadable } = await reminders.listAll()
    if (unreadable.length > 0) {
      logger.warn('calendar reminder rules that cannot be read are left out of the list', {
        meta: { userIds: [...unreadable] },
      })
    }
    return rules
  }

  async function saveReminders(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const userId = input.ownerUserId
    if (userId === null || input.id !== remindersRuleId(userId)) return NOT_FOUND
    // A cleared `mute` arrives as an absent key: the front door removes a `null`.
    const parsed = MyCalendarNotificationsSchema.safeParse({
      ...remindersConfigOf(defaultCalendarNotifications()),
      ...input.config,
      remindersEnabled: input.enabled,
    })
    if (!parsed.success) return invalid(parsed.error)
    if (Object.keys(parsed.data.followed).length > CALENDAR_NOTIFICATIONS_FOLLOWED_MAX) {
      const message = calendarText('en', 'reminders.tooManyFollowed', {
        count: CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
      })
      return { status: 'invalid', issues: [{ path: 'followed', message }] }
    }
    const done = await reminders.change(userId, input.ifRev, () => parsed.data, deps.now())
    if (done.status === 'conflict') {
      return { status: 'conflict', rule: remindersView(done.rule, 'en') }
    }
    deps.onRemindersChanged()
    return { status: 'saved', rule: remindersView(done.rule, 'en') }
  }

  async function saveDigest(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const { ownerUserId, id, ifRev, enabled } = input
    if (ownerUserId === null) return NOT_FOUND
    const parsed = DigestConfigSchema.safeParse(input.config)
    if (!parsed.success) return invalid(parsed.error)
    const issues: RuleIssue[] = []
    const name = input.name.trim()
    if (name === '') {
      issues.push({ path: 'name', message: calendarText('en', 'digest.nameRequired') })
    }
    if (parsed.data.schedule.modes !== undefined) {
      issues.push({ path: 'schedule', message: calendarText('en', 'digest.modesRefused') })
    }
    if (issues.length > 0) return { status: 'invalid', issues }
    const now = deps.now()
    const { config } = input
    if (id === undefined) {
      const created = await digests.create(deps.newId(), {
        ownerUserId,
        name,
        enabled,
        config,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      if (created === null) throw new Error('a new calendar digest got an id already in use')
      return { status: 'saved', rule: digestView(created, 'en') }
    }
    let conflict = false
    const stored = await digests.update(id, (current) => {
      if (current.ownerUserId !== ownerUserId) return null
      conflict = ifRev !== undefined && ifRev !== current.rev
      if (conflict) return null
      return { ...current, name, enabled, config, rev: current.rev + 1, updatedAt: now }
    })
    if (stored === null || stored.ownerUserId !== ownerUserId) return NOT_FOUND
    return { status: conflict ? 'conflict' : 'saved', rule: digestView(stored, 'en') }
  }

  return {
    listKinds: async ({ locale = 'en' }) => {
      const options = (await deps.calendars()).map((c) => ({ value: c.id, label: c.name }))
      return [digestKind(locale, options), remindersKind(locale, defaultCalendarNotifications())]
    },

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => [
      ...(kindId === undefined || kindId === REMINDERS_KIND_ID
        ? (await remindersOf(ownerUserId)).map((rule) => remindersView(rule, locale))
        : []),
      ...(kindId === undefined || kindId === DIGEST_KIND_ID
        ? (await digestsOf(ownerUserId)).map((rule) => digestView(rule, locale))
        : []),
    ],

    saveRule: async (input) => {
      if (input.kindId === REMINDERS_KIND_ID) return saveReminders(input)
      if (input.kindId === DIGEST_KIND_ID) return saveDigest(input)
      return NOT_FOUND
    },

    setRuleEnabled: async ({ id, enabled }) => {
      const userId = userOfRemindersId(id)
      if (userId !== null) {
        const done = await reminders.change(
          userId,
          undefined,
          (current) => ({ ...current, remindersEnabled: enabled }),
          deps.now(),
        )
        deps.onRemindersChanged()
        return { status: 'saved', rule: remindersView(done.rule, 'en') }
      }
      const stored = await digests.update(id, (current) =>
        current.enabled === enabled
          ? null
          : { ...current, enabled, rev: current.rev + 1, updatedAt: deps.now() },
      )
      return stored === null ? NOT_FOUND : { status: 'saved', rule: digestView(stored, 'en') }
    },

    deleteRule: async ({ id }) => {
      const userId = userOfRemindersId(id)
      if (userId !== null) {
        // The person is back to a rule never saved: they follow no calendar.
        await reminders.remove(userId)
        deps.onRemindersChanged()
        return { status: 'done' }
      }
      return (await digests.remove(id, deps.now())) ? { status: 'done' } : NOT_FOUND
    },

    testRule: async () => ({
      status: 'refused',
      code: 'cannot-test',
      message: 'Calendar rules cannot be tested.',
    }),

    removeUser: async ({ userId }) => {
      const { rules, unreadable } = await digests.list()
      if (unreadable.length > 0) {
        logger.warn('a deleted person may keep a calendar digest that cannot be read', {
          meta: { userId, ruleIds: [...unreadable] },
        })
      }
      const theirs = rules.filter((rule) => rule.ownerUserId === userId)
      for (const rule of theirs) await digests.remove(rule.id, deps.now())
      await reminders.remove(userId)
      deps.onRemindersChanged()
      logger.info('calendar rules of a deleted person removed', {
        meta: { userId, digests: theirs.length },
      })
      return { status: 'done' }
    },
  }
}
