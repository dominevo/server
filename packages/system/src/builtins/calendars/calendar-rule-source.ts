/**
 * The calendars' `notification-source` provider (planning#1504, D1244): the digests, and every
 * person's one reminder rule. The front door decides who may ask; what is checked here is that a
 * rule is the named owner's, that its settings can be used, and that nobody saved in between.
 */
import {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  defaultCalendarNotifications,
  type INotificationSourceProvider,
  type IScopedLogger,
  type Locale,
  type RuleChangeResult,
  type RuleIssue,
  type SaveSourceRuleInput,
  type SourceRule,
  type SourceRuleList,
  type UnreadableSourceRule,
} from '@dominevo/types'
import { z } from 'zod'
import {
  CalendarRuleUnreadableError,
  type CalendarNotifyStore,
  type StoredCalendarRule,
} from './calendar-notify-store.js'
import { isMuted } from './calendar-reminder-plan.js'
import {
  digestKind,
  digestSummary,
  REMINDERS_KIND_ID,
  SUGGESTED_REMINDERS_KEY,
  remindersConfigOf,
  remindersKind,
  remindersSummary,
} from './calendar-rule-kinds.js'
import { calendarText } from './calendar-texts.js'
import { DIGEST_KIND_ID, DigestConfigSchema, type DigestRule } from './digest/digest-rule.js'
import type { DigestStore } from './digest/digest-store.js'
import { KeptCalendarNotificationsSchema } from './record-kinds.js'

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

/** What is wrong with a setting, in the person's language. */
const ISSUE_TEXTS: Readonly<Record<Locale, z.core.$ZodErrorMap>> = {
  en: z.locales.en().localeError,
  it: z.locales.it().localeError,
}

function invalid(error: z.ZodError): RuleChangeResult {
  const issues: RuleIssue[] = error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }))
  return { status: 'invalid', issues }
}

interface ListedDigests {
  readonly rules: readonly DigestRule[]
  readonly unreadable: readonly UnreadableSourceRule[]
}

interface ListedReminders {
  readonly rules: readonly StoredCalendarRule[]
  readonly unreadable: readonly UnreadableSourceRule[]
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
      ...(rule.delivery !== undefined ? { delivery: rule.delivery } : {}),
      ownerUserId: rule.ownerUserId,
      config: { ...rule.config },
      rev: rule.rev,
      targets: { kind: 'ids', ids: parsed.success ? [...parsed.data.targetIds] : [] },
      ...(parsed.success ? { summary: digestSummary(locale, parsed.data) } : {}),
      ...(rule.lastSentAt !== undefined ? { lastSentAt: rule.lastSentAt } : {}),
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    }
  }

  function remindersView(rule: StoredCalendarRule, locale: Locale): SourceRule {
    const { settings, userId, rev, delivery } = rule
    return {
      id: remindersRuleId(userId),
      kindId: REMINDERS_KIND_ID,
      name: calendarText(locale, 'reminders.label'),
      enabled: settings.remindersEnabled,
      ...(delivery !== undefined ? { delivery } : {}),
      ownerUserId: userId,
      config: { ...remindersConfigOf(settings) },
      rev,
      // None chosen is none, never "all of their devices".
      targets: { kind: 'ids', ids: [...settings.destinationIds] },
      summary: remindersSummary(locale, settings, isMuted(settings, deps.now())),
      createdAt: rev,
      updatedAt: rev,
    }
  }

  /** `null` owner: the calendars have no house rule. */
  async function digestsOf(ownerUserId: string | null | undefined): Promise<ListedDigests> {
    if (ownerUserId === null) return { rules: [], unreadable: [] }
    const { rules, unreadable } = await digests.list()
    const isTheirs = (row: { readonly ownerUserId?: string }): boolean =>
      ownerUserId === undefined || row.ownerUserId === ownerUserId
    return {
      rules: rules.filter(isTheirs),
      unreadable: unreadable
        .filter(isTheirs)
        .map((row): UnreadableSourceRule => ({ ...row, kindId: DIGEST_KIND_ID })),
    }
  }

  function unreadableReminders(userId: string): UnreadableSourceRule {
    return { id: remindersRuleId(userId), kindId: REMINDERS_KIND_ID, ownerUserId: userId }
  }

  async function remindersOf(ownerUserId: string | null | undefined): Promise<ListedReminders> {
    if (ownerUserId === null) return { rules: [], unreadable: [] }
    if (ownerUserId === undefined) {
      const { rules, unreadable } = await reminders.listAll()
      return { rules, unreadable: unreadable.map(unreadableReminders) }
    }
    try {
      return { rules: [await reminders.read(ownerUserId)], unreadable: [] }
    } catch (err: unknown) {
      if (!(err instanceof CalendarRuleUnreadableError)) throw err
      return { rules: [], unreadable: [unreadableReminders(ownerUserId)] }
    }
  }

  async function saveReminders(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const { ownerUserId: userId, locale = 'en' } = input
    if (userId === null || input.id !== remindersRuleId(userId)) return NOT_FOUND
    // A cleared `mute` arrives as an absent key: the front door removes a `null`.
    const { [SUGGESTED_REMINDERS_KEY]: _hint, ...config } = input.config
    const parsed = KeptCalendarNotificationsSchema.safeParse(
      {
        ...remindersConfigOf(defaultCalendarNotifications()),
        ...config,
        remindersEnabled: input.enabled,
      },
      { error: ISSUE_TEXTS[locale] },
    )
    if (!parsed.success) return invalid(parsed.error)
    if (Object.keys(parsed.data.followed).length > CALENDAR_NOTIFICATIONS_FOLLOWED_MAX) {
      const message = calendarText(locale, 'reminders.tooManyFollowed', {
        count: CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
      })
      return { status: 'invalid', issues: [{ path: 'followed', message }] }
    }
    const done = await reminders.change(
      userId,
      input.ifRev,
      () => parsed.data,
      deps.now(),
      input.delivery,
    )
    if (done.status === 'conflict') {
      return { status: 'conflict', rule: remindersView(done.rule, locale) }
    }
    deps.onRemindersChanged()
    return { status: 'saved', rule: remindersView(done.rule, locale) }
  }

  async function saveDigest(input: SaveSourceRuleInput): Promise<RuleChangeResult> {
    const { ownerUserId, id, ifRev, enabled, locale = 'en' } = input
    if (ownerUserId === null) return NOT_FOUND
    const parsed = DigestConfigSchema.safeParse(input.config, { error: ISSUE_TEXTS[locale] })
    if (!parsed.success) return invalid(parsed.error)
    const issues: RuleIssue[] = []
    const name = input.name.trim()
    if (name === '') {
      issues.push({ path: 'name', message: calendarText(locale, 'digest.nameRequired') })
    }
    if (parsed.data.schedule.modes !== undefined) {
      issues.push({ path: 'schedule', message: calendarText(locale, 'digest.modesRefused') })
    }
    if (issues.length > 0) return { status: 'invalid', issues }
    const now = deps.now()
    const { config, delivery } = input
    const said = delivery !== undefined ? { delivery } : {}
    if (id === undefined) {
      const created = await digests.create(deps.newId(), {
        ownerUserId,
        name,
        enabled,
        ...said,
        config,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      if (created === null) throw new Error('a new calendar digest got an id already in use')
      return { status: 'saved', rule: digestView(created, locale) }
    }
    let conflict = false
    const stored = await digests.update(id, (current) => {
      if (current.ownerUserId !== ownerUserId) return null
      conflict = ifRev !== undefined && ifRev !== current.rev
      if (conflict) return null
      return { ...current, name, enabled, ...said, config, rev: current.rev + 1, updatedAt: now }
    })
    if (stored === null || stored.ownerUserId !== ownerUserId) return NOT_FOUND
    return { status: conflict ? 'conflict' : 'saved', rule: digestView(stored, locale) }
  }

  return {
    listKinds: async ({ locale = 'en' }) => {
      const options = (await deps.calendars()).map((c) => ({ value: c.id, label: c.name }))
      return [digestKind(locale, options), remindersKind(locale, defaultCalendarNotifications())]
    },

    listRules: async ({ kindId, ownerUserId, locale = 'en' }): Promise<SourceRuleList> => {
      const nothing = { rules: [], unreadable: [] }
      const wants = (id: string): boolean => kindId === undefined || kindId === id
      const people = wants(REMINDERS_KIND_ID) ? await remindersOf(ownerUserId) : nothing
      const listed = wants(DIGEST_KIND_ID) ? await digestsOf(ownerUserId) : nothing
      const unreadable = [...people.unreadable, ...listed.unreadable]
      return {
        rules: [
          ...people.rules.map((rule) => remindersView(rule, locale)),
          ...listed.rules.map((rule) => digestView(rule, locale)),
        ],
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },

    saveRule: async (input) => {
      if (input.kindId === REMINDERS_KIND_ID) return saveReminders(input)
      if (input.kindId === DIGEST_KIND_ID) return saveDigest(input)
      return NOT_FOUND
    },

    setRuleEnabled: async ({ id, enabled, locale = 'en' }) => {
      const userId = userOfRemindersId(id)
      if (userId !== null) {
        const done = await reminders.change(
          userId,
          undefined,
          (current) => ({ ...current, remindersEnabled: enabled }),
          deps.now(),
        )
        deps.onRemindersChanged()
        return { status: 'saved', rule: remindersView(done.rule, locale) }
      }
      const stored = await digests.update(id, (current) =>
        current.enabled === enabled
          ? null
          : { ...current, enabled, rev: current.rev + 1, updatedAt: deps.now() },
      )
      return stored === null ? NOT_FOUND : { status: 'saved', rule: digestView(stored, locale) }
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

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: calendarText(locale, 'cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      const { rules, unreadable } = await digests.list()
      if (unreadable.length > 0) {
        logger.warn('a deleted person may keep a calendar digest that cannot be read', {
          meta: { userId, ruleIds: unreadable.map((row) => row.id) },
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
