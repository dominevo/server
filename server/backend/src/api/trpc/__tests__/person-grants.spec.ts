/**
 * A person's grant items through the ONE matcher (D1130): role x method label x
 * device item / all-devices x child of a granted camera x unknown parentage x
 * feature grant on/off — and a legacy grant set beside it, unchanged.
 *
 * `checkScopeAccess` is what `protectedProcedure`, the event firehose filter,
 * share-link minting and the enumeration projection all ask, so the matrix is
 * asserted there.
 */
import { FEATURE_CATALOG, type GrantItem, type UserScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'
import {
  isBroadEventViewer,
  projectAddonPagesForPrincipal,
  projectAddonPagesResponse,
  projectListAllForPrincipal,
} from '../principal-visibility.js'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { intersectScopes, scopesWithin } from '../../../auth/scope-escalation.js'

const CAMERA = 3628
const SIREN = 3630 // child of CAMERA
const OTHER_CAMERA = 5000
const OTHER_SIREN = 5001 // child of OTHER_CAMERA
const UNKNOWN = 9999 // not in the persisted mirror

const PARENT: ReadonlyMap<number, number> = new Map([
  [SIREN, CAMERA],
  [OTHER_SIREN, OTHER_CAMERA],
])
const KNOWN: ReadonlySet<number> = new Set([CAMERA, SIREN, OTHER_CAMERA, OTHER_SIREN])

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => {
    const p = PARENT.get(id)
    return p === undefined ? [] : [p]
  },
  getType: (id) => (KNOWN.has(id) ? (PARENT.has(id) ? 'siren' : 'camera') : null),
  getLocation: () => null,
}

function grants(...items: GrantItem[]): readonly UserScope[] {
  return [{ type: 'grants', items }]
}
const ALL: GrantItem = { kind: 'all-devices' }
const device = (deviceId: number): GrantItem => ({ kind: 'device', deviceId })
const feat = (featureId: string): GrantItem => ({ kind: 'feature', featureId, effect: 'grant' })

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

function ok(scopes: readonly UserScope[], path: string, input?: unknown): boolean {
  return checkScopeAccess(scopes, path, input, lookup).ok
}

describe('person: method role', () => {
  it('reaches a device-labelled method (actuation, status) and a baseline system method', () => {
    const s = grants(ALL)
    expect(ok(s, 'switch.setState', { deviceId: SIREN, on: true })).toBe(true)
    expect(ok(s, 'motionTrigger.setMotionTrigger', { deviceId: SIREN, enabled: true })).toBe(true)
    expect(ok(s, 'snapshot.getSnapshot', { deviceId: CAMERA })).toBe(true)
    expect(ok(s, 'deviceManager.listAll', {})).toBe(true)
  })

  it('is refused an admin-labelled method, with the reason', () => {
    const r = checkScopeAccess(grants(ALL), 'alerts.list', {}, lookup)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('for administrators')
    expect(ok(grants(ALL), 'deviceState.getAllSnapshots', {})).toBe(false)
  })

  it('reaches a feature method only with its feature, and says which one is missing', () => {
    const path = 'faceGallery.assignFace'
    const input = { faceId: 'f', identityId: 'i' }
    const r = checkScopeAccess(grants(ALL), path, input, lookup)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain("'analytics.faces' feature")
    expect(ok(grants(ALL, feat('analytics.faces')), path, input)).toBe(true)
    expect(ok(grants(ALL, feat('media.library')), path, input)).toBe(false)
  })
})

describe('person: limited to the apps and functions granted by name', () => {
  const ONLY: GrantItem = { kind: 'only-granted-features' }
  const onlyMedia = grants(ALL, ONLY, feat('app:media'), feat('media.library'))

  it('is refused the functions every other viewer holds by default', () => {
    expect(ok(grants(ALL), 'weatherForecast.listPlaces', {})).toBe(true)
    const r = checkScopeAccess(onlyMedia, 'weatherForecast.listPlaces', {}, lookup)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain("'weather.view' feature")
    expect(ok(onlyMedia, 'dashboards.create', {})).toBe(false)
  })

  it('reaches the app picked for them, and only with its own function picked too', () => {
    expect(ok(onlyMedia, 'mediaCast.list', {})).toBe(true)
    expect(ok(grants(ALL, ONLY, feat('app:media')), 'mediaCast.list', {})).toBe(false)
    expect(ok(grants(ALL, ONLY, feat('media.library')), 'mediaCast.list', {})).toBe(false)
  })

  it('is not widened by a grant to the viewer role', async () => {
    await installPolicy({ 'weather.view': 'grant', 'app:viewer': 'grant' })
    expect(ok(onlyMedia, 'weatherForecast.listPlaces', {})).toBe(false)
  })
})

describe('person: calendar writes follow the opt-in calendars.edit feature (planning#1393)', () => {
  const EVENT = { title: 'Dentist', startMs: 1, endMs: 2 }
  const WRITES = [
    'calendarsEdit.createEvent',
    'calendarsEdit.updateEvent',
    'calendarsEdit.deleteEvent',
  ]
  const input = { calendarId: 'calendars:c', eventId: 'calendars:e', event: EVENT }

  it('refuses every write without the feature, naming it; allows it with the feature', () => {
    for (const path of WRITES) {
      const r = checkScopeAccess(grants(ALL), path, input, lookup)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason).toContain("'calendars.edit' feature")
      expect(ok(grants(ALL, feat('calendars.edit')), path, input)).toBe(true)
      // calendars.view is not enough to write
      expect(ok(grants(ALL, feat('calendars.view')), path, input)).toBe(false)
    }
  })

  it('the read stays open without the edit feature', () => {
    expect(ok(grants(ALL), 'calendarsRead.listCalendars')).toBe(true)
  })

  it('no role holds calendars.edit by default; calendars.view is on for every role', () => {
    const edit = FEATURE_CATALOG.find((f) => f.id === 'calendars.edit')
    const view = FEATURE_CATALOG.find((f) => f.id === 'calendars.view')
    expect(edit?.defaultRoles).toEqual([])
    expect(view?.defaultRoles).toEqual(['admin', 'viewer'])
  })
})

describe('person: names in events are shown to everyone who sees the event', () => {
  it('the face and plate of a track resolve without any feature', () => {
    const s = grants(ALL)
    expect(ok(s, 'faceGallery.getFaceByTrack', { deviceId: CAMERA, trackId: 't' })).toBe(true)
    expect(ok(s, 'faceGallery.listIdentities', {})).toBe(true)
    expect(ok(s, 'plateGallery.getPlateByTrack', { deviceId: CAMERA, trackId: 't' })).toBe(true)
  })

  it('but only on a granted camera', () => {
    const s = grants(device(OTHER_CAMERA))
    expect(ok(s, 'faceGallery.getFaceByTrack', { deviceId: CAMERA, trackId: 't' })).toBe(false)
  })
})

describe('person: devices (device items, children follow the parent)', () => {
  const set = (deviceId: number) => ({ deviceId, on: true })

  it('a granted camera admits itself and its children, never another camera', () => {
    const s = grants(device(CAMERA))
    expect(ok(s, 'snapshot.getSnapshot', { deviceId: CAMERA })).toBe(true)
    expect(ok(s, 'switch.setState', set(SIREN))).toBe(true)
    expect(ok(s, 'switch.setState', set(OTHER_SIREN))).toBe(false)
    expect(ok(s, 'snapshot.getSnapshot', { deviceId: OTHER_CAMERA })).toBe(false)
  })

  it('a child item does not admit its parent', () => {
    const s = grants(device(SIREN))
    expect(ok(s, 'switch.setState', set(SIREN))).toBe(true)
    expect(ok(s, 'snapshot.getSnapshot', { deviceId: CAMERA })).toBe(false)
  })

  it('a system method naming a device is cut the same way', () => {
    const s = grants(device(OTHER_CAMERA))
    expect(ok(s, 'recordingArchive.getDeviceConfig', { deviceId: CAMERA })).toBe(false)
    expect(ok(s, 'recordingArchive.getDeviceConfig', { deviceId: OTHER_CAMERA })).toBe(true)
  })

  it('unknown parentage fails closed; all-devices still covers it', () => {
    expect(ok(grants(ALL), 'switch.setState', set(UNKNOWN))).toBe(true)
    expect(ok(grants(device(CAMERA)), 'switch.setState', set(UNKNOWN))).toBe(false)
    expect(ok(grants(device(UNKNOWN)), 'switch.setState', set(UNKNOWN))).toBe(true)
  })

  it('a grants row is decided ALONE: a leftover broad grant beside it widens nothing', () => {
    const s: readonly UserScope[] = [
      ...grants(device(OTHER_CAMERA)),
      { type: 'category', target: 'device', access: ['view', 'create', 'delete'] },
      { type: 'category', target: 'system', access: ['view', 'create', 'delete'] },
    ]
    expect(ok(s, 'switch.setState', set(SIREN))).toBe(false)
    expect(ok(s, 'alerts.list', {})).toBe(false)
  })
})

describe('person: enumeration and the event firehose', () => {
  const fleet = [
    { id: CAMERA, type: 'camera', location: null, parentDeviceId: null },
    { id: SIREN, type: 'siren', location: null, parentDeviceId: CAMERA },
    { id: OTHER_CAMERA, type: 'camera', location: null, parentDeviceId: null },
  ]
  const rows = fleet.map((d) => ({ id: d.id, name: `d${d.id}`, type: d.type }))

  it('listAll is cut to the granted devices', () => {
    const out = projectListAllForPrincipal(rows, false, grants(device(OTHER_CAMERA)), fleet)
    expect(Array.isArray(out) ? out.map((r) => Reflect.get(r, 'id')) : out).toEqual([OTHER_CAMERA])
  })

  it('the firehose is unfiltered only with all-devices', () => {
    expect(isBroadEventViewer(grants(ALL))).toBe(true)
    expect(isBroadEventViewer(grants(device(CAMERA)))).toBe(false)
    expect(isBroadEventViewer(grants(feat('media.library')))).toBe(false)
  })
})

describe('legacy grants are decided exactly as before', () => {
  it('a category:system[view] user still reaches a protected system method', () => {
    const s: readonly UserScope[] = [{ type: 'category', target: 'system', access: ['view'] }]
    expect(ok(s, 'alerts.list', {})).toBe(true)
  })
})

describe('person: minting', () => {
  const held = grants(device(OTHER_CAMERA), feat('analytics.faces'))

  it('a person mints its own identical grant, never a wider one', () => {
    expect(scopesWithin(held, held, lookup).ok).toBe(true)
    expect(scopesWithin(grants(device(OTHER_CAMERA)), held, lookup).ok).toBe(false)
    expect(scopesWithin(grants(ALL, feat('analytics.faces')), held, lookup).ok).toBe(false)
  })

  it('a person mints a share link only over devices it is granted', () => {
    const share = (deviceIds: number[]) => [
      { type: 'share-view' as const, grant: { kind: 'grid-view' as const, deviceIds } },
    ]
    expect(scopesWithin(share([OTHER_CAMERA]), held, lookup).ok).toBe(true)
    expect(scopesWithin(share([CAMERA]), held, lookup).ok).toBe(false)
  })

  it("a token's grants row dies when the admin edits the subject's grant", () => {
    expect(intersectScopes(held, held, lookup)).toEqual(held)
    expect(intersectScopes(held, grants(device(OTHER_CAMERA)), lookup)).toEqual([])
  })
})

describe('person: an addon page follows its feature', () => {
  const page = (addonId: string, feature?: string) => ({
    addonId,
    bundleUrl: addonId,
    page: { feature },
  })
  const pages = [
    page('media-library', 'media.library'),
    page('pipeline-analytics'),
    page('benchmark', 'analytics.faces'),
  ]
  const ids = (out: readonly { addonId: string }[]) => out.map((p) => p.addonId)

  it('a person lists only the pages whose feature it holds; a page with no feature is admin only', () => {
    // media.library is a viewer default; analytics.faces is not (admin by default).
    expect(ids(projectAddonPagesForPrincipal(pages, grants(ALL)))).toEqual(['media-library'])
    expect(ids(projectAddonPagesForPrincipal(pages, grants(ALL, feat('analytics.faces'))))).toEqual(
      ['media-library', 'benchmark'],
    )
    const revoked: GrantItem = { kind: 'feature', featureId: 'media.library', effect: 'revoke' }
    expect(ids(projectAddonPagesForPrincipal(pages, grants(ALL, revoked)))).toEqual([])
  })

  it('a feature whose app root is revoked hides its page', () => {
    const root: GrantItem = { kind: 'feature', featureId: 'app:media', effect: 'revoke' }
    expect(ids(projectAddonPagesForPrincipal(pages, grants(ALL, root)))).toEqual([])
  })

  it('a response that does not parse as pages is an EMPTY list for a person (fail closed), never the raw answer', () => {
    const malformed: unknown = [{ addonId: 'media-library' }, 'junk']
    expect(projectAddonPagesResponse(malformed, grants(ALL, feat('media.library')))).toEqual([])
    expect(projectAddonPagesResponse({ not: 'a list' }, grants(ALL))).toEqual([])
  })

  it('a principal with no grants row (a token) is not cut here', () => {
    const token: readonly UserScope[] = [{ type: 'category', target: 'system', access: ['view'] }]
    expect(ids(projectAddonPagesForPrincipal(pages, token))).toEqual(ids(pages))
  })
})
