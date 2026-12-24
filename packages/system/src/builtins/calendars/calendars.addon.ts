/**
 * Hub calendars aggregator — walks `calendar-source` providers and stamps
 * cluster-stable ids (`<providerAddonId>:<localId>`). Owns per-user UI
 * preferences (colour / visibility) via `calendars:user-prefs`.
 */

import {
  BaseAddon,
  appSourceCapability,
  calendarNotificationsCapability,
  calendarSourceCapability,
  calendarsCapability,
  calendarsEditCapability,
  calendarsReadCapability,
  integrationInstancesCapability,
  listNotificationTargets,
  processTimeZoneOr,
  type CalendarEntry,
  type CalendarEvent,
  type CalendarListEventsInput,
  type CalendarPreferences,
  type CapCaller,
  type ICalendarSourceProvider,
  type ICalendarsProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'
import { createCalendarAppSource } from './app-source.js'
import { createCalendarNotificationsProvider } from './calendar-notifications-provider.js'
import { CalendarNotifyStore } from './calendar-notify-store.js'
import {
  CalendarListingMemo,
  localCalendarIdOf,
  stampCalendarId,
} from './calendars-checked-read.js'
import { withReminderChoices } from './calendars-edit-reminders.js'
import {
  CalendarReminderExceptions,
  overlayReminderChoices,
} from './calendar-reminder-exceptions.js'
import { CalendarReminderEngine } from './calendar-reminder-engine.js'
import { CalendarReminderLedger } from './calendar-reminder-ledger.js'
import { createCalendarsWriter } from './calendars-write.js'
import { createCalendarsReadProvider } from './calendars-read-provider.js'
import { defaultCalendarColor } from './calendar-color.js'
import { CalendarPrefsStore, patchCalendarPreference } from './calendar-prefs-store.js'
import { ImportedCalendars, importedCalendarRecordKinds } from './imported-calendar.js'
import { calendarsRecordKinds } from './record-kinds.js'

/** Listing calendars is a cache walk; listing events hits HA once per broker. */
const PER_SOURCE_TIMEOUT_MS = 8_000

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
    const reminders = new CalendarReminderEngine({
      rules: notifyStore,
      ledger: CalendarReminderLedger.of(records),
      choices: (calendarIds) => exceptions.forCalendars(calendarIds),
      pruneChoices: (nowMs, stillThere) => exceptions.pruneEnded(nowMs, stillThere),
      targets: () => listNotificationTargets(this.ctx.api),
      isAdmin: async (userId) =>
        (await this.ctx.api.userManagement.listUsers.query()).some(
          (user) => user.id === userId && user.isAdmin,
        ),
      read: {
        sources: () => this.sources(),
        timeoutMs: PER_SOURCE_TIMEOUT_MS,
        logger: this.ctx.logger,
        listing,
      },
      send: {
        raise: (input) => this.ctx.api.notificationSend.raise.mutate(input),
        cancel: (input) => this.ctx.api.notificationSend.cancel.mutate(input),
      },
      logger: this.ctx.logger,
      now: () => Date.now(),
      timeZone: () => processTimeZoneOr('UTC', this.ctx.logger),
    })
    this.reminders = reminders
    reminders.start()
    const provider: ICalendarsProvider = {
      listCalendars: async () => this.listCalendars(),
      listEvents: async (input) => this.listEvents(input),
      getPreferences: async ({ caller }) => this.getPreferences(caller),
      setCalendarPreference: async ({ caller, calendarId, visible, color }) =>
        this.setCalendarPreference(caller, { calendarId, visible, color }),
      importCalendarEvents: async ({ instanceId, rows }) =>
        this.importer().replaceEvents(instanceId, rows),
    }
    this.ctx.logger.info('Initialized — aggregating calendar-source providers')
    return [
      { capability: calendarsCapability, provider },
      {
        capability: calendarsReadCapability,
        provider: createCalendarsReadProvider(provider, this.ctx.logger),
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
            onWritten: (change) => reminders.requestSync(change),
          },
        ),
      },
      {
        capability: calendarNotificationsCapability,
        provider: createCalendarNotificationsProvider({
          store: notifyStore,
          logger: this.ctx.logger,
          now: () => Date.now(),
          targets: () => listNotificationTargets(this.ctx.api),
          users: async () =>
            (await this.ctx.api.userManagement.listUsers.query()).map((user) => ({
              userId: user.id,
              label: user.displayName ?? user.username,
              isAdmin: user.isAdmin,
            })),
          onChanged: () => reminders.requestSync(),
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
