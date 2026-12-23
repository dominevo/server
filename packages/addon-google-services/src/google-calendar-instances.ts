/**
 * The calendars a Google account imports as `integration-instances` (D1013): one `calendars`
 * record per (account, calendar), linking to its account through the link primitive. The calendar
 * source reads the records; nothing is stored on the account.
 */
import {
  buildLinkedInstances,
  type ConfigUISchema,
  type IntegrationTestConnectionResult,
  linkedId,
  type RecordIntegrationInstances,
  type RecordsAccess,
  type ResolvedInstance,
} from '@dominevo/types'
import { randomBytes } from 'node:crypto'
import { type GoogleCalendarBody, googleCalendarsEntryKind } from './broker-record-kinds.js'
import { stampCalendarId } from './google-broker-registry.js'
import { looksLikeAddress } from './google-calendar-source.js'
import { asTestResult, type GoogleProbeAnswer } from './google-instances.js'

export const GOOGLE_CALENDAR_INSTANCE_KIND = 'calendar'

/** One calendar an account can import, as the account lists it. */
export interface GoogleCalendarOption {
  readonly value: string
  readonly label: string
}

export interface GoogleCalendarInstancesDeps {
  /** The calendars one signed-in account lists; empty while it is not signed in. */
  readonly catalog: (accountId: string) => Promise<readonly GoogleCalendarOption[]>
  /**
   * The Test of a calendar is the probe of the account it links to: a Calendar read and the Gmail
   * send scope, on the stored OAuth session (no token leaves the addon).
   */
  readonly testAccount: (accountId: string) => Promise<GoogleProbeAnswer>
  /** Re-read the selection after any change. */
  readonly onChanged: () => Promise<void>
}

/** The stamped ids each account imports, each with the id of the calendar record that imports it. */
export function selectedStampedIds(
  rows: readonly ResolvedInstance<GoogleCalendarBody>[],
): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const out = new Map<string, Map<string, string>>()
  for (const row of rows) {
    const { accountId, calendarId } = row.body
    if (!row.enabled || accountId === '' || calendarId === '') continue
    const picked = out.get(accountId) ?? new Map<string, string>()
    picked.set(stampCalendarId(accountId, calendarId), row.id)
    out.set(accountId, picked)
  }
  return out
}

/**
 * The name each of one account's selected calendars is listed under while the account cannot be
 * asked: the name Google last gave (kept on the record), else the record's own name.
 */
export function selectedCalendarNames(
  rows: readonly ResolvedInstance<GoogleCalendarBody>[],
  brokerId: string,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const row of rows) {
    const { accountId, calendarId, calendarName, name } = row.body
    if (!row.enabled || accountId !== brokerId || calendarId === '') continue
    const listed = calendarName ?? ''
    const known = listed !== '' && !looksLikeAddress(listed) ? listed : name
    if (known !== '') out.set(stampCalendarId(accountId, calendarId), known)
  }
  return out
}

/**
 * Keep the name Google gave a calendar on its own `calendars` record, so it outlives a restart;
 * true when it changed the record. Goes through the record kind's store; it does not fire the instance change hook.
 */
export async function rememberCalendarName(
  records: Pick<RecordsAccess, 'kind'>,
  instanceId: string,
  name: string,
): Promise<boolean> {
  const store = records.kind(googleCalendarsEntryKind)
  if (looksLikeAddress(name)) return false
  const stored = await store.get(instanceId)
  if (stored === null || stored.data.calendarName === name) return false
  await store.patch(instanceId, { calendarName: name })
  return true
}

export function buildGoogleCalendarInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: GoogleCalendarInstancesDeps,
): RecordIntegrationInstances<GoogleCalendarBody> {
  const instances: RecordIntegrationInstances<GoogleCalendarBody> = buildLinkedInstances(records, {
    kind: googleCalendarsEntryKind,
    instanceKind: GOOGLE_CALENDAR_INSTANCE_KIND,
    description: {
      role: 'services',
      instanceMode: 'multiple',
      kind: GOOGLE_CALENDAR_INSTANCE_KIND,
      canTest: true,
      kinds: [
        {
          id: GOOGLE_CALENDAR_INSTANCE_KIND,
          label: 'Google calendar',
          functionCap: 'calendar-source',
          role: 'services',
          canTest: true,
        },
      ],
    },
    labels: {
      accountId: {
        label: 'Google account',
        description: 'The account this calendar belongs to.',
      },
    },
    alsoConfigured: (body) => body.calendarId !== '',
    dynamicSections: async (accountId): Promise<ConfigUISchema['sections']> => [
      {
        id: 'google-calendar-pick',
        title: 'Calendar',
        titleKey: 'google-services:instances.s_google-calendar-pick.title',
        columns: 1,
        fields: [
          {
            type: 'select',
            key: 'calendarId',
            label: 'Calendar',
            labelKey: 'google-services:instances.s_google-calendar-pick.calendarId.label',
            options: [...(await deps.catalog(accountId))],
            description: 'The calendars of that account. Sign the account in to see them.',
            descriptionKey:
              'google-services:instances.s_google-calendar-pick.calendarId.description',
          },
        ],
      },
    ],
    test: async ({ id, values }): Promise<IntegrationTestConnectionResult> => {
      const typed = linkedId(values, 'accountId')
      const stored = typed === undefined && id !== null ? await instances.getResolved(id) : null
      const accountId = typed ?? (stored === null ? undefined : linkedId(stored, 'accountId'))
      if (accountId === undefined) {
        return {
          success: false,
          status: 'inconclusive',
          error: 'Pick the Google account this calendar belongs to first',
        }
      }
      return asTestResult(await deps.testAccount(accountId))
    },
    mintId: () => `cal_${randomBytes(6).toString('hex')}`,
    onChanged: deps.onChanged,
  })
  return instances
}
