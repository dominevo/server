/**
 * A paired watch sees what its user sees (planning#1334). A device-bound credential carries
 * capability rows only, so `deviceTiles.getTiles` (a system-scope method that names devices) was
 * refused on every device. Its device reach is its OWNER's, read now; its capability grants stay
 * exactly the watch's.
 *
 * Disarm: make `authorizeProcedureFor` return `own` unconditionally and the admin and shared
 * rows fail; drop the `ownerVerdict.ok` test and the unshared row passes (wrongly).
 * Remove the notification-own-history grant from WATCH_EXTENSION_GRANTS and the own-history row fails (#1344).
 * Drop `deviceReachProven` from the second authorize and the allowed rows fail again.
 */
import { DEVICE_EXTENSION_SCOPE, type CredentialScope, type UserScope } from '@dominevo/types'
import { authorize, type DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { deviceCredentialScopes } from '../../../auth/device-credential.js'
import { authorizeProcedureFor } from '../device-access.js'
import type { AuthenticatedAgent } from '../trpc.context.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: () => 'bob',
  getGrantees: (id) => (id === 7 ? ['alice'] : []),
}

const ALL_DEVICES: readonly UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]
type Owner = NonNullable<AuthenticatedAgent['liveViewOwner']>
const ADMIN_OWNER: Owner = { isAdmin: true, scopes: [] }

function watch(owner: AuthenticatedAgent['liveViewOwner']): AuthenticatedAgent {
  return {
    id: 'alice',
    username: 'token:watch device 6610',
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: true,
    // What the mint writes for this owner, never a hand-built list (planning#1544).
    scopes: deviceCredentialScopes(owner ?? ADMIN_OWNER, 'watch'),
    interactive: false,
    userDelegated: false,
    deviceBinding: 6610,
    ...(owner !== undefined ? { liveViewOwner: owner } : {}),
  }
}

const tiles = (deviceIds: number[]) => ({ deviceIds, locale: 'en' })

describe('a watch token reaches its owner devices', () => {
  it('an admin owner: getTiles on any device', () => {
    const user = watch({ isAdmin: true, scopes: [] })
    expect(authorizeProcedureFor(user, 'deviceTiles.getTiles', tiles([5, 7, 9]), lookup).ok).toBe(
      true,
    )
  })

  it('a regular owner: a shared device is read, an unshared one is refused', () => {
    const user = watch({ isAdmin: false, scopes: ALL_DEVICES })
    expect(authorizeProcedureFor(user, 'deviceTiles.getTiles', tiles([7]), lookup).ok).toBe(true)
    const refused = authorizeProcedureFor(user, 'deviceTiles.getTiles', tiles([5]), lookup)
    expect(refused.ok).toBe(false)
  })

  it('a token with no owner facts keeps today refusal', () => {
    const user = watch(undefined)
    expect(authorizeProcedureFor(user, 'deviceTiles.getTiles', tiles([7]), lookup).ok).toBe(false)
  })

  it('the capability grants stay the watch: camera-controls is refused even for an admin owner', () => {
    const user = watch({ isAdmin: true, scopes: [] })
    const verdict = authorizeProcedureFor(user, 'cameraControls.run', { deviceId: 5 }, lookup)
    expect(verdict.ok).toBe(false)
  })

  it('the watch reads its owner own notification history, and no notification-rules read or write (planning#1344)', () => {
    const user = watch({ isAdmin: false, scopes: ALL_DEVICES })
    const own = authorizeProcedureFor(
      user,
      'notificationOwnHistory.getOwnHistory',
      { limit: 20 },
      lookup,
    )
    expect(own.ok).toBe(true)
    // The admin tier is asked AFTER the procedure target: the all-users history read stays refused.
    const principal = {
      subjectId: 'alice',
      scopes: user.scopes ?? [],
      isAdmin: false,
      interactive: false,
    }
    for (const path of ['notificationRules.getHistory', 'notificationRules.resolveArtifactUrl']) {
      expect(authorize(principal, { kind: 'admin-tier', path }).ok).toBe(false)
    }
  })

  it('a credential holding the weather read asks for a forecast, and neither searches or saves a place nor sees the sources (planning#1660)', () => {
    const user: AuthenticatedAgent = {
      ...watch(undefined),
      scopes: [
        DEVICE_EXTENSION_SCOPE,
        { type: 'capability', target: 'weather-forecast', access: ['view'] },
      ],
    }
    const reaches = (path: string) => authorizeProcedureFor(user, path, {}, lookup).ok
    expect(['getForecast', 'listPlaces'].map((m) => reaches(`weatherForecast.${m}`))).toEqual([
      true,
      true,
    ])
    for (const path of [
      'weatherForecast.searchPlaces',
      'weatherForecast.addPlace',
      'weatherForecast.renamePlace',
      'weatherForecast.removePlace',
      'weatherForecastAdmin.listSources',
      'weatherForecastSource.getForecast',
    ]) {
      expect(reaches(path), path).toBe(false)
    }
  })

  it('a phone credential holding calendars-read reads the two calendar methods and no other calendars method (planning#1364)', () => {
    const scopes: readonly CredentialScope[] = [
      DEVICE_EXTENSION_SCOPE,
      { type: 'capability', target: 'calendars-read', access: ['view'] },
    ]
    const user: AuthenticatedAgent = { ...watch(undefined), scopes }
    expect(authorizeProcedureFor(user, 'calendarsRead.listCalendars', undefined, lookup).ok).toBe(
      true,
    )
    const window = { startMs: 0, endMs: 1 }
    expect(authorizeProcedureFor(user, 'calendarsRead.listEvents', window, lookup).ok).toBe(true)
    for (const path of ['calendars.listCalendars', 'calendars.listEvents']) {
      expect(authorizeProcedureFor(user, path, window, lookup).ok).toBe(false)
    }
    // A credential without the grant (an owner who lacks the feature) reads nothing.
    const bare: AuthenticatedAgent = { ...watch(undefined), scopes: [DEVICE_EXTENSION_SCOPE] }
    expect(authorizeProcedureFor(bare, 'calendarsRead.listCalendars', undefined, lookup).ok).toBe(
      false,
    )
  })

  it('a share-view principal stays refused on the calendars read', () => {
    const user: AuthenticatedAgent = {
      ...watch(undefined),
      scopes: [
        { type: 'share-view', grant: { kind: 'grid-view', deviceIds: [5] } },
        { type: 'capability', target: 'calendars-read', access: ['view'] },
      ],
    }
    expect(authorizeProcedureFor(user, 'calendarsRead.listCalendars', undefined, lookup).ok).toBe(
      false,
    )
  })
})

describe('the reads of the system widgets (planning#1667)', () => {
  const METHODS = [
    'getDeviceAttention',
    'getSystemSummary',
    'getClusterSummary',
    'getRecordingSummary',
  ]

  it.each([
    'watch',
    'phone',
  ] as const)('the credential of a %s reaches them as it reaches readValues, whoever owns it', (surface) => {
    // The provider judges the person: an owner who is no administrator is refused there.
    for (const owner of [ADMIN_OWNER, { isAdmin: false, scopes: ALL_DEVICES }]) {
      const user = { ...watch(owner), scopes: deviceCredentialScopes(owner, surface) }
      for (const method of ['readValues', ...METHODS]) {
        expect(authorizeProcedureFor(user, `deviceTiles.${method}`, {}, lookup).ok).toBe(true)
      }
    }
  })

  it('and reaches none of the administrator methods they are read from', () => {
    const user = watch(ADMIN_OWNER)
    for (const path of [
      'notificationRules.getStandingState',
      'recordingArchive.getFleetState',
      'nodes.directory',
    ]) {
      expect(authorizeProcedureFor(user, path, {}, lookup).ok).toBe(false)
    }
  })
})

describe('the owner reach is the device credential only (planning#1334 follow-up)', () => {
  it('a phone credential (DEVICE_EXTENSION_GRANTS) of an admin owner reads getTiles on any device', () => {
    const phone: AuthenticatedAgent = {
      ...watch({ isAdmin: true, scopes: [] }),
      username: 'token:push device 6608',
      deviceBinding: 6608,
      scopes: deviceCredentialScopes(ADMIN_OWNER, 'phone'),
    }
    expect(authorizeProcedureFor(phone, 'deviceTiles.getTiles', tiles([5, 7, 9]), lookup).ok).toBe(
      true,
    )
  })

  it('a phone credential of a regular owner is refused on an unshared device, naming the device', () => {
    const phone: AuthenticatedAgent = {
      ...watch({ isAdmin: false, scopes: ALL_DEVICES }),
      deviceBinding: 6608,
      scopes: deviceCredentialScopes({ isAdmin: false, scopes: ALL_DEVICES }, 'phone'),
    }
    const refused = authorizeProcedureFor(phone, 'deviceTiles.getTiles', tiles([5]), lookup)
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.denial).toBe('scope')
      expect(refused.reason).toContain('Device 5 is not shared with this user')
    }
  })

  it('a token WITHOUT a deviceBinding gains nothing from an admin owner fact', () => {
    const { deviceBinding: _bound, ...unbound } = watch({ isAdmin: true, scopes: [] })
    const verdict = authorizeProcedureFor(unbound, 'deviceTiles.getTiles', tiles([7]), lookup)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.reason).toContain('Device 7 is outside your device scope')
  })

  it('the refusal of a grant the watch lacks keeps its own reason, not the owner reach', () => {
    const verdict = authorizeProcedureFor(
      watch({ isAdmin: true, scopes: [] }),
      'cameraControls.run',
      { deviceId: 5 },
      lookup,
    )
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.reason).not.toContain('outside your device scope')
      expect(verdict.denial).toBe('scope')
    }
  })
})
