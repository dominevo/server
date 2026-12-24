/**
 * Whether the owner of a calendar rule may still see the calendars, asked at the moment something
 * is sent (planning#1504): a rule outlives an account that was disabled or lost the Calendar app,
 * and must then send nothing. The rule itself is never touched. Asked by the calendars and, for the
 * digests that are still there, by the notification centre.
 */
import { CALENDARS_VIEW_FEATURE } from '../capabilities/calendars-read.cap.js'
import type { UserScope } from '../schemas/auth-records.js'
import { grantItemsOf } from '../schemas/device-selector.js'
import {
  appRootId,
  type FeatureCatalog,
  resolveEffectiveFeatures,
  type RoleOverrides,
} from './features.js'

/** `unknown`: it could not be read. Never "no": what waits for it stays owed. */
export type CalendarAccess = 'allowed' | 'disabled' | 'not-allowed' | 'unknown'

export interface CalendarPerson {
  readonly id: string
  readonly isAdmin: boolean
  readonly access: CalendarAccess
}

export interface CalendarAccount {
  readonly id: string
  readonly isAdmin: boolean
  readonly disabled: boolean
  readonly scopes: readonly UserScope[]
}

export interface CalendarPeopleReads {
  readonly accounts: () => Promise<readonly CalendarAccount[]>
  readonly features: () => Promise<{
    readonly catalog: FeatureCatalog
    readonly roleOverrides: RoleOverrides
  }>
}

/** Whether the catalog can say who holds the feature: it and its app are in it. */
function knowsCalendars(catalog: FeatureCatalog): boolean {
  const entry = catalog.find((candidate) => candidate.id === CALENDARS_VIEW_FEATURE)
  if (entry?.kind !== 'feature') return false
  return catalog.some((candidate) => candidate.id === appRootId(entry.app))
}

/** Everybody and their access NOW. A list of people that cannot be read throws. */
export async function readCalendarPeople(
  reads: CalendarPeopleReads,
  onUnread: (error: unknown) => void,
): Promise<readonly CalendarPerson[]> {
  const accounts = await reads.accounts()
  let features: Awaited<ReturnType<CalendarPeopleReads['features']>> | null = null
  try {
    features = await reads.features()
    if (!knowsCalendars(features.catalog)) {
      throw new Error(`the feature catalog does not have ${CALENDARS_VIEW_FEATURE}`)
    }
  } catch (error: unknown) {
    features = null
    onUnread(error)
  }
  return accounts.map(({ id, isAdmin, disabled, scopes }): CalendarPerson => {
    if (disabled) return { id, isAdmin, access: 'disabled' }
    if (isAdmin) return { id, isAdmin, access: 'allowed' }
    if (features === null) return { id, isAdmin, access: 'unknown' }
    const items = grantItemsOf(scopes)
    const holds =
      items !== null &&
      resolveEffectiveFeatures({
        ...features,
        access: { kind: 'grants', items: [...items] },
      }).has(CALENDARS_VIEW_FEATURE)
    return { id, isAdmin, access: holds ? 'allowed' : 'not-allowed' }
  })
}

/** Why a rule of this person sends nothing now; `gone`: there is no such person. */
export function calendarAccessOf(
  people: readonly CalendarPerson[],
  userId: string,
): CalendarAccess | 'gone' {
  return people.find((person) => person.id === userId)?.access ?? 'gone'
}
