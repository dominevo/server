/**
 * What a digest reads: the events of its calendars, and WHY the read is not the whole truth when
 * it is not. An empty calendar and a calendar nobody could read are two different answers here, so
 * a digest never says "nothing planned" because a source failed.
 */
import { calendarEventLocalSpan, type CalendarEvent } from '@dominevo/types'
import {
  listCalendarsChecked,
  owningSourceOf,
  readCalendarsChecked,
  type CalendarsCheckedReadDeps,
} from '../calendars-checked-read.js'
import { messageOf } from '../calendars-write-access.js'
import type { DigestConfig } from './digest-rule.js'

export interface DigestReadDeps {
  readonly read: CalendarsCheckedReadDeps
  /** The installed addons that offer calendars, running or not. A throw: could not be read. */
  readonly installedSources: () => Promise<readonly string[]>
}

export interface DigestReading {
  readonly events: readonly CalendarEvent[]
  /** What could not be read, for the log. Empty = the read is complete. */
  readonly missing: readonly string[]
}

function ownerAmong(calendarId: string, sourceIds: readonly string[]): string | undefined {
  return sourceIds.find((sourceId) => calendarId.startsWith(`${sourceId}:`))
}

export async function readDigestCalendars(
  deps: DigestReadDeps,
  config: Pick<DigestConfig, 'calendars' | 'calendarsExclude'>,
  window: { readonly startMs: number; readonly endMs: number },
): Promise<DigestReading> {
  const missing: string[] = []
  const sources = deps.read.sources()
  const running = new Set(sources.map((source) => source.id))
  let notRunning: readonly string[] = []
  let rosterError: string | null = null
  try {
    notRunning = (await deps.installedSources()).filter((id) => !running.has(id))
  } catch (err: unknown) {
    rosterError = messageOf(err)
  }
  const chosen = config.calendars ?? []
  const asked =
    chosen.length === 0
      ? undefined
      : {
          sourceIds: [
            ...new Set(
              chosen.flatMap((id) => {
                const source = owningSourceOf(id, sources)
                return source === null ? [] : [source.id]
              }),
            ),
          ],
        }
  const listing = await listCalendarsChecked(deps.read, asked)
  const listed = listing.calendars.map((calendar) => calendar.id)
  for (const sourceId of listing.unanswered) missing.push(`source ${sourceId} did not answer`)
  let calendarIds: readonly string[]
  if (chosen.length > 0) {
    // A chosen calendar its source no longer lists is gone; one whose source is off is unknown.
    for (const id of chosen) {
      if (owningSourceOf(id, sources) !== null) continue
      const off = ownerAmong(id, notRunning)
      if (off !== undefined) missing.push(`source ${off} is not running`)
      else if (rosterError !== null) missing.push(`owner of ${id} unknown: ${rosterError}`)
    }
    calendarIds = listed.filter((id) => chosen.includes(id))
  } else {
    for (const id of notRunning) missing.push(`source ${id} is not running`)
    if (rosterError !== null) missing.push(`installed sources unknown: ${rosterError}`)
    const excluded = new Set(config.calendarsExclude ?? [])
    calendarIds = listed.filter((id) => !excluded.has(id))
  }
  if (calendarIds.length === 0) return { events: [], missing: [...new Set(missing)] }
  const read = await readCalendarsChecked(deps.read, { ...window, calendarIds })
  for (const unread of read.unread) missing.push(`calendar ${unread.calendarId}: ${unread.reason}`)
  // The window is the source's to honour: one that answers with an event already over is not believed.
  const events = read.events.filter((e) => calendarEventLocalSpan(e).endMs > window.startMs)
  return { events, missing: [...new Set(missing)] }
}
