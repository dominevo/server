/**
 * Whether a stored grant allows event writes: the pure scope check, and the wiring from the
 * broker registry's stored scopes through the calendar source's `listCalendars` (planning#1393).
 */
import { describe, expect, it, vi } from 'vitest'
import { buildGoogleCalendarAccounts } from '../google-calendar-accounts.js'
import { createGoogleCalendarSource, type GoogleCalendarApi } from '../google-calendar-source.js'
import { GoogleBrokerRegistry } from '../google-broker-registry.js'
import {
  GOOGLE_CALENDAR_FULL_SCOPE,
  GOOGLE_CALENDAR_SCOPE,
  grantsCalendarWrite,
} from '../google-types.js'

const READONLY = 'https://www.googleapis.com/auth/calendar.readonly'

describe('grantsCalendarWrite', () => {
  it('calendar.readonly does not allow writes', () => {
    expect(grantsCalendarWrite(READONLY)).toBe(false)
  })
  it('calendar.events and the full calendar scope do', () => {
    expect(grantsCalendarWrite(GOOGLE_CALENDAR_SCOPE)).toBe(true)
    expect(grantsCalendarWrite(GOOGLE_CALENDAR_FULL_SCOPE)).toBe(true)
    expect(grantsCalendarWrite(`openid ${READONLY} ${GOOGLE_CALENDAR_SCOPE}`)).toBe(true)
  })
  it('an empty grant does not', () => {
    expect(grantsCalendarWrite('')).toBe(false)
  })
  it('matches whole scopes, never a substring', () => {
    expect(grantsCalendarWrite(`${GOOGLE_CALENDAR_FULL_SCOPE}.readonly`)).toBe(false)
    expect(grantsCalendarWrite(`${GOOGLE_CALENDAR_SCOPE}.extra`)).toBe(false)
    expect(grantsCalendarWrite(`x${GOOGLE_CALENDAR_FULL_SCOPE}`)).toBe(false)
  })
})

describe('buildGoogleCalendarAccounts: stored scopes reach listCalendars', () => {
  function listed(scopes: string) {
    const registry = new GoogleBrokerRegistry()
    registry.seedFrom(
      [
        {
          id: 'google_001',
          name: 'G',
          clientId: 'c',
          clientSecret: 's',
          calendarFilter: '',
          fromAddress: '',
          fromName: '',
        },
      ],
      [
        {
          id: 'google_001',
          accountEmail: 'a@example.com',
          refreshToken: 'r',
          scopes,
          needsReauth: false,
        },
      ],
    )
    const api: GoogleCalendarApi = {
      listCalendars: async () => [{ id: 'a@g', summary: 'A', accessRole: 'owner' }],
      listEvents: async () => [],
      insertEvent: async () => ({ id: 'x' }),
      patchEvent: async () => ({ id: 'x' }),
      deleteEvent: async () => undefined,
      getEvent: async () => ({ id: 'unused' }),
      moveEvent: async () => ({ id: 'unused' }),
    }
    const provider = createGoogleCalendarSource({
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      accounts: () => buildGoogleCalendarAccounts(registry, () => api),
      selectedCalendarIds: () => new Map([['google_001:a@g', 'cal_a']]),
    })
    return provider.listCalendars()
  }

  it('a read-only stored grant lists the calendar without writes', async () => {
    expect((await listed(READONLY))[0]?.writes).toEqual([])
  })
  it('a calendar.events grant lists all three writes', async () => {
    expect((await listed(GOOGLE_CALENDAR_SCOPE))[0]?.writes).toEqual(['create', 'update', 'delete'])
  })
})
