/** Who may see the calendars at the moment something is sent (planning#1504). */
import { describe, expect, it } from 'vitest'
import { CALENDARS_VIEW_FEATURE } from '../../capabilities/calendars-read.cap.js'
import type { UserScope } from '../../schemas/auth-records.js'
import { appRootId, type FeatureCatalog } from '../features.js'
import { calendarAccessOf, readCalendarPeople, type CalendarAccount } from '../calendar-people.js'

const APP = 'calendar'
const CATALOG: FeatureCatalog = [
  {
    kind: 'app-root',
    id: appRootId(APP),
    app: APP,
    addonId: 'apps',
    label: { key: 'x', fallback: 'Calendar' },
    defaultRoles: ['viewer'],
  },
  {
    kind: 'feature',
    id: CALENDARS_VIEW_FEATURE,
    app: APP,
    addonId: 'apps',
    label: { key: 'x', fallback: 'View' },
    defaultRoles: ['viewer'],
  },
]
const grants = (effect?: 'grant' | 'revoke'): UserScope[] => [
  {
    type: 'grants',
    items:
      effect === undefined ? [] : [{ kind: 'feature', featureId: CALENDARS_VIEW_FEATURE, effect }],
  },
]
const account = (id: string, over: Partial<CalendarAccount> = {}): CalendarAccount => ({
  id,
  isAdmin: false,
  disabled: false,
  scopes: grants(),
  ...over,
})
const ACCOUNTS = [
  account('default'),
  account('revoked', { scopes: grants('revoke') }),
  account('off', { disabled: true }),
  account('no-grants', { scopes: [] }),
  account('admin', { isAdmin: true, scopes: [] }),
  account('admin-off', { isAdmin: true, disabled: true, scopes: [] }),
]

describe('access to the calendars', () => {
  const read = (catalog: () => Promise<FeatureCatalog>, unread: unknown[] = []) =>
    readCalendarPeople(
      {
        accounts: async () => ACCOUNTS,
        features: async () => ({ catalog: await catalog(), roleOverrides: {} }),
      },
      (error) => unread.push(error),
    )
  const byId = async (catalog: () => Promise<FeatureCatalog>) => {
    const people = await read(catalog)
    return [...ACCOUNTS.map(({ id }) => id), 'gone'].map((id) => calendarAccessOf(people, id))
  }

  it('an administrator, or a person who holds the feature, with an enabled account', async () => {
    expect(await byId(async () => CATALOG)).toEqual([
      'allowed',
      'not-allowed',
      'disabled',
      'not-allowed',
      'allowed',
      'disabled',
      'gone',
    ])
  })

  it.each<[string, () => Promise<FeatureCatalog>]>([
    ['cannot be read', () => Promise.reject(new Error('down'))],
    ['does not have the calendars yet', async () => []],
    ['does not have their app', async () => CATALOG.filter((entry) => entry.kind === 'feature')],
  ])('a catalog that %s is no "no": only administrators are decided', async (_what, catalog) => {
    expect(await byId(catalog)).toEqual([
      'unknown',
      'unknown',
      'disabled',
      'unknown',
      'allowed',
      'disabled',
      'gone',
    ])
    const unread: unknown[] = []
    await read(catalog, unread)
    expect(unread).toHaveLength(1)
  })
})
