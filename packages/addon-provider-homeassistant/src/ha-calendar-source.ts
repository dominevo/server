/**
 * Home Assistant calendar-source — discovers `calendar.*` entities and
 * fetches events via `calendar.get_events` with `return_response`.
 *
 * `calendar.list_events` was removed in HA 2024.6; calling it rejects with a
 * plain object (not an Error), which previously logged as `[object Object]`
 * and left the admin Calendars page empty.
 */

import { createHash } from 'node:crypto'
import type {
  CalendarCreateEventInput,
  CalendarEvent,
  CalendarInfo,
  CalendarListEventsCheckedResult,
  CalendarListEventsInput,
  CalendarUnread,
  CalendarWriteResult,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import type { PublishTargetHa } from './ha-integration-manager.js'
import { type HaEntityState, HaEntityStateSchema } from './ha-types.js'

/** One Home Assistant connection, as this source needs it. */
export interface HaCalendarManager {
  /** Whether the snapshot says what Home Assistant has right now. */
  statesAreLive(): boolean
  snapshotAllStates(): Readonly<Record<string, HaEntityState>>
  publish(target: PublishTargetHa, payload: unknown): Promise<unknown>
}

export interface HaCalendarBroker {
  readonly brokerId: string
  readonly manager: HaCalendarManager
}

/** The connections of the addon, as this source needs them (the broker registry is one). */
export interface HaCalendarBrokers {
  listManagers(): readonly HaCalendarBroker[]
}

export interface HaCalendarSourceDeps {
  readonly brokers: HaCalendarBrokers
  readonly logger: IScopedLogger
  /**
   * Entity ids to import (`calendar.*`) from ONE broker, each mapped to the id of the calendar
   * record that imports it: the selection is a fact of each Home Assistant instance (D985), so a
   * pick on one never selects a same-named entity on another. Empty = import nothing.
   */
  readonly selectedCalendarIds: (brokerId: string) => ReadonlyMap<string, string>
}

function isCalendarEntity(entityId: string): boolean {
  return entityId.startsWith('calendar.')
}

/** HA `CalendarEntityFeature.CREATE_EVENT`: the entity accepts `calendar.create_event`. */
const HA_CALENDAR_CREATE_EVENT = 1

/**
 * Whether the entity can take a new event. HA publishes the capability as the `supported_features`
 * bit mask; an entity that does not say is treated as read-only rather than guessed writable.
 */
function canCreateEvents(state: HaEntityState): boolean {
  const features = state.attributes['supported_features']
  return typeof features === 'number' && (features & HA_CALENDAR_CREATE_EVENT) !== 0
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The `calendar.create_event` service data of a draft (all-day: dates, `end_date` exclusive). */
export function haCreateEventData(
  event: CalendarCreateEventInput['event'],
): Record<string, string> {
  const optional: Record<string, string> = {
    ...(event.description !== undefined && event.description !== ''
      ? { description: event.description }
      : {}),
    ...(event.location !== undefined && event.location !== '' ? { location: event.location } : {}),
  }
  return event.allDay === true
    ? {
        summary: event.title,
        start_date: isoDate(event.startMs),
        end_date: isoDate(event.endMs),
        ...optional,
      }
    : {
        summary: event.title,
        start_date_time: new Date(event.startMs).toISOString(),
        end_date_time: new Date(event.endMs).toISOString(),
        ...optional,
      }
}

/** The name of a calendar whose state is not known: its entity id, made readable. */
function nameFromEntityId(entityId: string): string {
  const name = entityId
    .replace(/^calendar\./, '')
    .replace(/_/g, ' ')
    .trim()
  return name.length > 0 ? name : entityId
}

function calendarName(state: HaEntityState): string {
  const friendly = state.attributes['friendly_name']
  if (typeof friendly === 'string' && friendly.trim().length > 0) return friendly.trim()
  return nameFromEntityId(state.entity_id)
}

/** What a person reads on a calendar of a Home Assistant that is not connected. */
const NOT_CONNECTED_DETAIL = 'Home Assistant is not connected; it is asked again on the next read.'

/** HA errors from `sendMessagePromise` are plain objects, not `Error`. */
export function formatHaError(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>
    const message = rec['message']
    if (typeof message === 'string' && message.length > 0) {
      const code = rec['code']
      return typeof code === 'string' || typeof code === 'number'
        ? `${String(code)}: ${message}`
        : message
    }
    try {
      return JSON.stringify(err)
    } catch {
      return Object.prototype.toString.call(err)
    }
  }
  return String(err)
}

export function parseHaDate(value: unknown): number | null {
  if (typeof value !== 'string' || value.length === 0) return null
  // All-day: `YYYY-MM-DD` is a DATE, kept as UTC midnight whatever the hub's
  // timezone is (see the CalendarEvent time contract). Timed: ISO with `T`,
  // or HA's `YYYY-MM-DD HH:mm:ss`.
  const normalised =
    value.length === 10
      ? `${value}T00:00:00.000Z`
      : value.includes('T')
        ? value
        : value.replace(' ', 'T')
  const ms = Date.parse(normalised)
  return Number.isFinite(ms) ? ms : null
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

function asEntityState(raw: unknown): HaEntityState | null {
  const parsed = HaEntityStateSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/**
 * HA's `calendar.get_events` response shape (return_response):
 * `{ response: { [entity_id]: { events: [...] } } }` — also tolerates a
 * bare `{ [entity_id]: { events } }` or a legacy flat `{ events: [...] }`.
 */
export function extractEvents(
  result: unknown,
  entityId: string,
): readonly Record<string, unknown>[] {
  if (!isRecord(result)) return []
  const response = isRecord(result['response']) ? result['response'] : result
  if (isRecord(response)) {
    const forEntity = response[entityId]
    if (isRecord(forEntity) && Array.isArray(forEntity['events'])) {
      return forEntity['events'].filter(isRecord)
    }
    // Multi-entity payload without a matching key — do not steal another
    // calendar's events; the caller iterates entity ids itself.
    if (entityId in response) return []
  }
  if (Array.isArray(result['events'])) {
    return result['events'].filter(isRecord)
  }
  return []
}

/**
 * The id of an event Home Assistant gave no uid: built from what the event IS (its start, end and
 * title), never from its position in the answer, which changes with the window that was read. A
 * reminder planned for the event must find the same id on the next read (planning#1452).
 * `ordinal` tells truly identical events apart; they are always read together.
 */
function uidLessEventId(
  entityId: string,
  startMs: number,
  endMs: number,
  title: string,
  ordinal: number,
): string {
  const digest = createHash('sha256')
    .update(`${String(endMs)}\u0000${title}`)
    .digest('hex')
  const base = `${entityId}:${String(startMs)}:${digest.slice(0, 12)}`
  return ordinal === 0 ? base : `${base}:${String(ordinal)}`
}

/** `ordinal`: how many events with the same start, end and title came before this one. */
export function mapEvent(
  entityId: string,
  raw: Record<string, unknown>,
  ordinal: number,
): CalendarEvent | null {
  const startRaw = raw['start']
  const endRaw = raw['end']
  const startMs = parseHaDate(
    isRecord(startRaw)
      ? (startRaw['dateTime'] ?? startRaw['date'])
      : (raw['start'] ?? raw['start_date_time'] ?? raw['dtstart']),
  )
  const endMs =
    parseHaDate(
      isRecord(endRaw)
        ? (endRaw['dateTime'] ?? endRaw['date'])
        : (raw['end'] ?? raw['end_date_time'] ?? raw['dtend']),
    ) ?? startMs
  if (startMs === null || endMs === null) return null
  const summary = raw['summary'] ?? raw['title']
  const title = typeof summary === 'string' ? summary : '(no title)'
  const uid = raw['uid'] ?? raw['id']
  const id =
    typeof uid === 'string' && uid.length > 0
      ? `${entityId}:${uid}`
      : uidLessEventId(entityId, startMs, endMs, title, ordinal)
  const description = raw['description']
  const location = raw['location']
  const allDay =
    (isRecord(startRaw) && typeof startRaw['date'] === 'string') ||
    (typeof raw['start'] === 'string' && (raw['start'] as string).length === 10)
  return {
    id,
    calendarId: entityId,
    title,
    startMs,
    endMs,
    ...(allDay ? { allDay: true } : {}),
    ...(typeof description === 'string' && description.length > 0 ? { description } : {}),
    ...(typeof location === 'string' && location.length > 0 ? { location } : {}),
  }
}

/** One `get_events` call can target many calendars (HA keys the response). */
async function fetchEventsForEntities(
  manager: Pick<HaCalendarManager, 'publish'>,
  entityIds: readonly string[],
  startIso: string,
  endIso: string,
): Promise<readonly CalendarEvent[]> {
  if (entityIds.length === 0) return []
  const target: PublishTargetHa = {
    domain: 'calendar',
    service: 'get_events',
    entityId: entityIds.length === 1 ? entityIds[0]! : entityIds,
    returnResponse: true,
  }
  const result = await manager.publish(target, {
    start_date_time: startIso,
    end_date_time: endIso,
  })
  const out: CalendarEvent[] = []
  for (const entityId of entityIds) {
    const seen = new Map<string, number>()
    for (const raw of extractEvents(result, entityId)) {
      const first = mapEvent(entityId, raw, 0)
      if (first === null) continue
      const ordinal = seen.get(first.id) ?? 0
      seen.set(first.id, ordinal + 1)
      out.push(ordinal === 0 ? first : (mapEvent(entityId, raw, ordinal) ?? first))
    }
  }
  return out
}

export function createHaCalendarSource(deps: HaCalendarSourceDeps): ICalendarSourceProvider {
  /**
   * The events of the requested calendars, and every requested calendar that was NOT read: the
   * call failed, or no connected Home Assistant lists the entity right now (a disconnected one
   * has no states at all). Its missing events are "unknown", not "none".
   */
  async function readEvents(
    input: CalendarListEventsInput,
  ): Promise<CalendarListEventsCheckedResult> {
    const startIso = new Date(input.startMs).toISOString()
    const endIso = new Date(input.endMs).toISOString()
    const wanted =
      input.calendarIds !== undefined && input.calendarIds.length > 0
        ? new Set(input.calendarIds)
        : null

    const out: CalendarEvent[] = []
    const read = new Set<string>()
    const failed = new Set<string>()
    for (const { brokerId, manager } of deps.brokers.listManagers()) {
      const selected = deps.selectedCalendarIds(brokerId)
      // Not connected: nothing is read, so every requested calendar ends up unread below.
      if (!manager.statesAreLive()) continue
      const states = manager.snapshotAllStates()
      const entityIds = Object.keys(states).filter((id) => {
        if (!isCalendarEntity(id)) return false
        if (!selected.has(id)) return false
        return wanted === null || wanted.has(id)
      })
      if (entityIds.length === 0) continue
      try {
        const events = await fetchEventsForEntities(manager, entityIds, startIso, endIso)
        for (const ev of events) out.push(ev)
        for (const id of entityIds) read.add(id)
      } catch (err) {
        for (const id of entityIds) failed.add(id)
        deps.logger.warn('HA calendar.get_events failed', {
          meta: {
            entityIds,
            brokerId,
            error: formatHaError(err),
          },
        })
      }
    }
    const unread: CalendarUnread[] = [...failed, ...(wanted ?? [])]
      .filter((id, index, all) => all.indexOf(id) === index)
      .filter((id) => failed.has(id) || !read.has(id))
      .map((calendarId) => ({ calendarId, reason: 'unreachable' as const }))
    return { events: out.toSorted((a, b) => a.startMs - b.startMs), unread }
  }

  return {
    /**
     * `calendar.create_event`. Home Assistant exposes no update or delete SERVICE (only its
     * websocket UI commands), so this source implements neither: the aggregator answers
     * `unsupported` for them, and `writes` here lists only `create`.
     */
    createEvent: async (input: CalendarCreateEventInput): Promise<CalendarWriteResult> => {
      for (const { brokerId, manager } of deps.brokers.listManagers()) {
        if (!deps.selectedCalendarIds(brokerId).has(input.calendarId)) continue
        const raw = manager.snapshotAllStates()[input.calendarId]
        const state = raw === undefined ? null : asEntityState(raw)
        if (state === null) continue
        if (!canCreateEvents(state)) {
          return { ok: false, reason: 'read-only', detail: 'this calendar cannot create events' }
        }
        try {
          await manager.publish(
            { domain: 'calendar', service: 'create_event', entityId: input.calendarId },
            haCreateEventData(input.event),
          )
          return { ok: true }
        } catch (err) {
          const detail = formatHaError(err)
          deps.logger.warn('HA calendar.create_event failed', {
            meta: { entityId: input.calendarId, brokerId, error: detail },
          })
          return { ok: false, reason: 'source-failed', detail }
        }
      }
      return { ok: false, reason: 'not-found', detail: `no calendar '${input.calendarId}'` }
    },

    listCalendars: async (): Promise<readonly CalendarInfo[]> => {
      const out: CalendarInfo[] = []
      for (const { brokerId, manager } of deps.brokers.listManagers()) {
        const selected = deps.selectedCalendarIds(brokerId)
        if (!manager.statesAreLive()) {
          // No states to list from. The selected calendars are still this connection's: they are
          // listed as unreadable, because a calendar missing from an answered list reads as
          // "removed" and takes its planned reminders with it (planning#1452, D49).
          for (const [entityId, instanceId] of selected) {
            out.push({
              id: entityId,
              instanceId,
              name: nameFromEntityId(entityId),
              source: 'ha',
              enabled: true,
              writes: [],
              readBlocked: { reason: 'unreachable', detail: NOT_CONNECTED_DETAIL },
            })
          }
          continue
        }
        const states = manager.snapshotAllStates()
        for (const [entityId, raw] of Object.entries(states)) {
          if (!isCalendarEntity(entityId)) continue
          const instanceId = selected.get(entityId)
          if (instanceId === undefined) continue
          const state = asEntityState(raw)
          if (state === null) continue
          out.push({
            id: entityId,
            instanceId,
            name: calendarName(state),
            source: 'ha',
            enabled: state.state !== 'unavailable',
            writes: canCreateEvents(state) ? ['create'] : [],
          })
        }
      }
      return out
    },

    listEvents: async (input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> =>
      (await readEvents(input)).events,
    listEventsChecked: (input: CalendarListEventsInput): Promise<CalendarListEventsCheckedResult> =>
      readEvents(input),
  }
}

/** Discover every HA calendar entity (ignores the import filter) — for settings catalog. */
export function listHaCalendarCatalog(
  brokers: HaCalendarBrokers,
  onlyBrokerId?: string,
): readonly { readonly value: string; readonly label: string }[] {
  const out: { value: string; label: string }[] = []
  const seen = new Set<string>()
  for (const { brokerId, manager } of brokers.listManagers()) {
    if (onlyBrokerId !== undefined && brokerId !== onlyBrokerId) continue
    const states = manager.snapshotAllStates()
    for (const [entityId, raw] of Object.entries(states)) {
      if (!isCalendarEntity(entityId) || seen.has(entityId)) continue
      const state = asEntityState(raw)
      if (state === null) continue
      seen.add(entityId)
      out.push({ value: entityId, label: calendarName(state) })
    }
  }
  return out.toSorted((a, b) => a.label.localeCompare(b.label))
}
