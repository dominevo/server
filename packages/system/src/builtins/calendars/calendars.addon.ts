/**
 * Hub calendars aggregator — walks `calendar-source` providers and stamps
 * cluster-stable ids (`<providerAddonId>:<localId>`). Owns per-user UI
 * preferences (colour / visibility) via `calendars:user-prefs`.
 */

import {
  BaseAddon,
  appSourceCapability,
  calendarDigestAdoptionCapability,
  calendarSourceCapability,
  calendarsCapability,
  calendarsEditCapability,
  calendarsReadCapability,
  integrationInstancesCapability,
  notificationSourceCapability,
  serviceSourceCapability,
  processTimeZoneOr,
  type CalendarEntry,
  type CalendarEvent,
  type CalendarListEventsInput,
  type CalendarPerson,
  type CalendarPreferences,
  readCalendarPeople,
  type CapCaller,
  type ICalendarSourceProvider,
  type ICalendarsProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import {
  installedHoldersOf,
  listAllNotificationTargets,
} from '../shared/all-notification-targets.js'
import { serviceChangeAnnouncer } from '../shared/service-changed.js'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'
import { createCalendarAppSource } from './app-source.js'
import { CalendarNotifyStore } from './calendar-notify-store.js'
import { createCalendarRuleSource } from './calendar-rule-source.js'
import {
  CalendarListingMemo,
  CALENDAR_LISTING_FRESH_MS,
  listCalendarsChecked,
  type CalendarsCheckedListing,
  type CalendarsCheckedReadDeps,
  type ListedCalendar,
  localCalendarIdOf,
  stampCalendarId,
} from './calendars-checked-read.js'
import { messageOf } from './calendars-write-access.js'
import { withReminderChoices } from './calendars-edit-reminders.js'
import {
  CalendarReminderExceptions,
  overlayReminderChoices,
} from './calendar-reminder-exceptions.js'
import { CalendarReminderEngine } from './calendar-reminder-engine.js'
import { CalendarReminderLedger } from './calendar-reminder-ledger.js'
import { createCalendarsWriter } from './calendars-write.js'
import { createCalendarsReadProvider } from './calendars-read-provider.js'
import { CALENDARS_SERVICE_ID } from './calendars-service.js'
import { createCalendarsServiceSource } from './calendars-service-source.js'
import type { CalendarColorOf } from './calendar-blocks.js'
import { defaultCalendarColor } from './calendar-color.js'
import { CalendarPrefsStore, patchCalendarPreference } from './calendar-prefs-store.js'
import { createDigestAdoption, type DigestUser } from './digest/digest-adoption.js'
import { CalendarDigestProducer } from './digest/digest-producer.js'
import { DigestStore } from './digest/digest-store.js'
import { ImportedCalendars, importedCalendarRecordKinds } from './imported-calendar.js'
import { calendarsRecordKinds } from './record-kinds.js'

/** Listing calendars is a cache walk; listing events hits HA once per broker. */
const PER_SOURCE_TIMEOUT_MS = 8_000
/** A rule form is read under a 5 s limit: it opens without the calendars of a slower source. */
const FORM_LISTING_TIMEOUT_MS = 3_000
/** The door to the services waits 5 seconds for everything, the events after this list included. */
const SERVICE_LISTING_TIMEOUT_MS = 1_500

function withSystemColors(
  entry: Omit<CalendarEntry, 'defaultColor' | 'color' | 'visible'>,
): CalendarEntry {
  const defaultColor = defaultCalendarColor(entry.id)
  return {
    ...entry,
    defaultColor,
    color: defaultColor,
    visible: true,
  }
}

export class CalendarsAddon extends BaseAddon {
  readonly id = 'calendars'
  private prefsStore: CalendarPrefsStore | null = null
  private imported: ImportedCalendars | null = null
  private exceptions: CalendarReminderExceptions | null = null
  private reminders: CalendarReminderEngine | null = null
  private digests: CalendarDigestProducer | null = null

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('calendars needs ctx.records on the hub')
    }
    await records.declare(calendarsRecordKinds)
    await records.declare(importedCalendarRecordKinds)
    this.prefsStore = CalendarPrefsStore.of(records)
    const imported = new ImportedCalendars(records, this.ctx.logger)
    this.imported = imported
    const exceptions = CalendarReminderExceptions.of(records)
    this.exceptions = exceptions
    const notifyStore = CalendarNotifyStore.of(records)
    // What the sources listed lately, shared by the plan pass and the write path.
    const listing = new CalendarListingMemo(() => Date.now())
    const read: CalendarsCheckedReadDeps = {
      sources: () => this.sources(),
      timeoutMs: PER_SOURCE_TIMEOUT_MS,
      logger: this.ctx.logger,
      listing,
    }
    const reminders = new CalendarReminderEngine({
      rules: notifyStore,
      ledger: CalendarReminderLedger.of(records),
      choices: (calendarIds) => exceptions.forCalendars(calendarIds),
      reviewChoices: (nowMs, look) => exceptions.review(nowMs, look),
      targets: () => listAllNotificationTargets(this.ctx.api),
      people: () => this.people(),
      read,
      send: {
        raise: (input) => this.ctx.api.notificationSend.raise.mutate(input),
        cancel: (input) => this.ctx.api.notificationSend.cancel.mutate(input),
      },
      logger: this.ctx.logger,
      now: () => Date.now(),
      timeZone: () => processTimeZoneOr('UTC', this.ctx.logger),
      colorsOf: (userId) => this.colorsOf(userId),
    })
    this.reminders = reminders
    reminders.start()
    const digestStore = DigestStore.of(records)
    const digests = new CalendarDigestProducer({
      store: digestStore,
      people: () => this.people(),
      targets: () => listAllNotificationTargets(this.ctx.api),
      read,
      installedSources: () => installedHoldersOf(this.ctx.api, 'calendar-source'),
      raise: (input) => this.ctx.api.notificationSend.raise.mutate(input),
      colorsOf: (userId) => this.colorsOf(userId),
      logger: this.ctx.logger,
      now: () => Date.now(),
    })
    this.digests = digests
    digests.start()
    const changed = serviceChangeAnnouncer(this.ctx.eventBus, this.id, CALENDARS_SERVICE_ID)
    const provider: ICalendarsProvider = {
      listCalendars: async () => this.listCalendars(),
      listEvents: async (input) => this.listEvents(input),
      getPreferences: async ({ caller }) => this.getPreferences(caller),
      setCalendarPreference: async ({ caller, calendarId, visible, color }) =>
        this.setCalendarPreference(caller, { calendarId, visible, color }),
      importCalendarEvents: async ({ instanceId, rows }) => {
        const result = await this.importer().replaceEvents(instanceId, rows)
        changed(stampCalendarId(this.id, instanceId))
        return result
      },
    }
    this.ctx.logger.info('Initialized — aggregating calendar-source providers')
    return [
      { capability: calendarsCapability, provider },
      {
        capability: calendarsReadCapability,
        provider: createCalendarsReadProvider(provider, this.ctx.logger, read),
      },
      {
        capability: calendarsEditCapability,
        provider: withReminderChoices(
          createCalendarsWriter({
            sources: () => this.sources(),
            logger: this.ctx.logger,
            timeoutMs: PER_SOURCE_TIMEOUT_MS,
          }),
          {
            exceptions,
            listing,
            sources: () => this.sources(),
            timeoutMs: PER_SOURCE_TIMEOUT_MS,
            logger: this.ctx.logger,
            now: () => Date.now(),
            onWritten: (change) => {
              reminders.requestSync(change)
              changed(change.calendarId)
            },
          },
        ),
      },
      {
        capability: notificationSourceCapability,
        provider: createCalendarRuleSource({
          reminders: notifyStore,
          digests: digestStore,
          calendars: () => this.calendarChoices(read, listing),
          logger: this.ctx.logger,
          now: () => Date.now(),
          newId: () => randomUUID(),
          onRemindersChanged: () => reminders.requestSync(),
        }),
      },
      {
        capability: calendarDigestAdoptionCapability,
        provider: createDigestAdoption({
          store: digestStore,
          users: () => this.users(),
          targets: () => listAllNotificationTargets(this.ctx.api),
          logger: this.ctx.logger,
          now: () => Date.now(),
        }),
      },
      {
        capability: serviceSourceCapability,
        provider: createCalendarsServiceSource({
          read,
          calendars: () => this.everyCalendar(read, listing),
          now: () => Date.now(),
        }),
      },
      { capability: calendarSourceCapability, provider: imported.source() },
      { capability: appSourceCapability, provider: createCalendarAppSource() },
      {
        capability: integrationInstancesCapability,
        provider: imported.instances.toProvider(),
      },
    ]
  }

  protected async onShutdown(): Promise<void> {
    this.reminders?.stop()
    this.reminders = null
    this.digests?.stop()
    this.digests = null
  }

  private async users(): Promise<readonly DigestUser[]> {
    return (await this.ctx.api.userManagement.listUsers.query()).map((user) => ({
      id: user.id,
      isAdmin: user.isAdmin,
    }))
  }

  /** Everybody, and whether they may see the calendars now. */
  private people(): Promise<readonly CalendarPerson[]> {
    const { api, logger } = this.ctx
    return readCalendarPeople(
      {
        accounts: () => api.userManagement.listUsers.query(),
        features: async () => {
          const [catalog, overrides] = await Promise.all([
            api.permissions.getCatalog.query(),
            api.permissions.getRoleOverrides.query(),
          ])
          return { catalog: catalog.entries, roleOverrides: overrides.viewer }
        },
      },
      (error) => {
        logger.warn('who may see the calendars cannot be read; what is due stays owed', {
          meta: { error: messageOf(error) },
        })
      },
    )
  }

  /** The calendars a rule form offers: what the sources listed lately, else what they list now. */
  private async calendarChoices(
    read: CalendarsCheckedReadDeps,
    memo: CalendarListingMemo,
  ): Promise<readonly ListedCalendar[]> {
    const { calendars, unanswered } = await this.listedLately(read, memo, FORM_LISTING_TIMEOUT_MS)
    if (unanswered.length > 0) {
      this.ctx.logger.warn('calendar rule form: calendars of a source that did not answer', {
        meta: { sources: [...unanswered] },
      })
    }
    return calendars
  }

  /**
   * Every calendar, for the service: of a source that does not answer now, the ones it listed last.
   * Throws while a source never listed any, or its calendars would read as not there.
   */
  private async everyCalendar(
    read: CalendarsCheckedReadDeps,
    memo: CalendarListingMemo,
  ): Promise<readonly ListedCalendar[]> {
    const { calendars, unanswered } = await this.listedLately(
      read,
      memo,
      SERVICE_LISTING_TIMEOUT_MS,
    )
    const last = unanswered.flatMap((sourceId) => {
      const kept = memo.recent(sourceId, Number.POSITIVE_INFINITY)
      if (kept === null) throw new Error(`the calendars of "${sourceId}" are not known yet`)
      return kept
    })
    return [...calendars, ...last]
  }

  /** What the sources listed lately, else what they list now. */
  private async listedLately(
    read: CalendarsCheckedReadDeps,
    memo: CalendarListingMemo,
    timeoutMs: number,
  ): Promise<CalendarsCheckedListing> {
    const known: ListedCalendar[] = []
    const ask: string[] = []
    for (const source of this.sources()) {
      const recent = memo.recent(source.id, CALENDAR_LISTING_FRESH_MS)
      if (recent === null) ask.push(source.id)
      else known.push(...recent)
    }
    if (ask.length === 0) return { calendars: known, unanswered: [] }
    const listed = await listCalendarsChecked({ ...read, timeoutMs }, { sourceIds: ask })
    return { calendars: [...known, ...listed.calendars], unanswered: listed.unanswered }
  }

  private importer(): ImportedCalendars {
    if (this.imported === null) {
      throw new Error('calendars import store not initialized')
    }
    return this.imported
  }

  private prefs(): CalendarPrefsStore {
    if (this.prefsStore === null) {
      throw new Error('calendars prefs store not initialized')
    }
    return this.prefsStore
  }

  private sources(): readonly {
    readonly id: string
    readonly provider: ICalendarSourceProvider
  }[] {
    const entries =
      this.capabilities?.getCollectionEntries<ICalendarSourceProvider>('calendar-source') ?? []
    return entries.map(([id, provider]) => ({ id, provider }))
  }

  private async listCalendars(): Promise<readonly CalendarEntry[]> {
    const sources = this.sources()
    const settled = await settleSourcesWithTimeout<CalendarEntry>(
      sources.map(
        (s) =>
          [
            s.id,
            async (): Promise<readonly CalendarEntry[]> => {
              const list = await s.provider.listCalendars()
              return list.map((cal) =>
                withSystemColors({
                  ...cal,
                  id: stampCalendarId(s.id, cal.id),
                  providerAddonId: s.id,
                }),
              )
            },
          ] as const,
      ),
      PER_SOURCE_TIMEOUT_MS,
    )
    const out: CalendarEntry[] = []
    for (const [sourceId, result] of settled) {
      if (result.ok) {
        for (const entry of result.value) out.push(entry)
      } else {
        this.ctx.logger.warn('calendar-source provider failed', {
          meta: { sourceId, error: result.error.message },
        })
      }
    }
    return out
  }

  private async listEvents(input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> {
    const sources = this.sources()
    const wanted = input.calendarIds !== undefined ? new Set(input.calendarIds) : null
    const settled = await settleSourcesWithTimeout<CalendarEvent>(
      sources.map((s) => {
        const localIds: readonly string[] | undefined =
          wanted === null
            ? undefined
            : [...wanted]
                .map((id) => localCalendarIdOf(id, s.id))
                .filter((id): id is string => id !== null)
        return [
          s.id,
          async (): Promise<readonly CalendarEvent[]> => {
            if (wanted !== null && localIds !== undefined && localIds.length === 0) {
              return []
            }
            const events = await s.provider.listEvents({
              startMs: input.startMs,
              endMs: input.endMs,
              ...(localIds !== undefined ? { calendarIds: [...localIds] } : {}),
            })
            return events.map(
              (ev): CalendarEvent => ({
                ...ev,
                calendarId: stampCalendarId(s.id, ev.calendarId),
                id: stampCalendarId(s.id, ev.id),
                ...(ev.seriesId !== undefined
                  ? { seriesId: stampCalendarId(s.id, ev.seriesId) }
                  : {}),
              }),
            )
          },
        ] as const
      }),
      PER_SOURCE_TIMEOUT_MS,
    )
    const out: CalendarEvent[] = []
    for (const [sourceId, result] of settled) {
      if (result.ok) {
        for (const ev of result.value) out.push(ev)
      } else {
        this.ctx.logger.warn('calendar-source listEvents failed', {
          meta: { sourceId, error: result.error.message },
        })
      }
    }
    return this.withReminderChoices(out.toSorted((a, b) => a.startMs - b.startMs))
  }

  /** The hub's per-event reminder choices over what the sources answered. */
  private async withReminderChoices(
    events: readonly CalendarEvent[],
  ): Promise<readonly CalendarEvent[]> {
    if (this.exceptions === null || events.length === 0) return events
    try {
      const choices = await this.exceptions.forCalendars(events.map((e) => e.calendarId))
      return overlayReminderChoices(events, choices)
    } catch (err: unknown) {
      // The calendar is still shown; only the reminder plan must not go on without the choices.
      this.ctx.logger.warn('calendar events listed without their reminder choices', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return events
    }
  }

  /** The colour a person gave each calendar, else the one everybody sees. A colour delays nothing. */
  private async colorsOf(userId: string): Promise<CalendarColorOf> {
    try {
      const { calendars } = await this.prefs().load(userId)
      return (id) => calendars[id]?.color ?? defaultCalendarColor(id)
    } catch (err: unknown) {
      this.ctx.logger.warn('calendar colours could not be read; the default ones are drawn', {
        meta: { userId, error: messageOf(err) },
      })
      return defaultCalendarColor
    }
  }

  private async getPreferences(caller: CapCaller): Promise<CalendarPreferences> {
    return this.prefs().load(caller.userId)
  }

  private async setCalendarPreference(
    caller: CapCaller,
    patch: {
      readonly calendarId: string
      readonly visible?: boolean
      readonly color?: string | null
    },
  ): Promise<CalendarPreferences> {
    const store = this.prefs()
    const current = await store.load(caller.userId)
    const next = patchCalendarPreference(current, patch.calendarId, {
      visible: patch.visible,
      color: patch.color,
    })
    await store.save(caller.userId, next, Date.now())
    return next
  }
}

export default CalendarsAddon
