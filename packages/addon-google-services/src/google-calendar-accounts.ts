/**
 * The calendar source's view of the Google accounts: one entry per broker, with the write grant
 * read from the scopes Google stored for it. Kept apart from the addon so a spec can drive the
 * stored-scopes → `listCalendars` path without booting the addon.
 */
import type { GoogleBrokerRegistry } from './google-broker-registry.js'
import type { GoogleCalendarAccountView, GoogleCalendarApi } from './google-calendar-source.js'
import { grantsCalendarWrite } from './google-types.js'

export function buildGoogleCalendarAccounts(
  registry: Pick<GoogleBrokerRegistry, 'listEntries' | 'isConnected' | 'getOauth'>,
  apiFor: (brokerId: string) => GoogleCalendarApi,
): readonly GoogleCalendarAccountView[] {
  return registry.listEntries().map((entry) => ({
    brokerId: entry.id,
    connected: registry.isConnected(entry.id),
    canWriteEvents: grantsCalendarWrite(registry.getOauth(entry.id)?.scopes ?? ''),
    api: apiFor(entry.id),
  }))
}
