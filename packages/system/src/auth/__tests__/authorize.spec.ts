/**
 * `authorize(principal, target)` — the ONE door (D1118, planning#857 P1).
 *
 * The table is every target x every kind of principal. Its rows are the
 * verdicts the five old matchers gave (the backend's `addon-route-authorization`
 * and `credential-principals` specs are the golden for the same decisions
 * driven through the real verifier); the mesh rows are the node decisions the
 * gate used to take on its own.
 *
 * Disarm (each flips rows below): drop the share-view branch of
 * `authorizeProcedure` / `authorizeAddonRoute`; drop the `personSession`
 * exclusion of a `protected` custom action; drop the `access === 'admin'`
 * refusal of an addon route; drop the forbidden-action list of the mesh.
 */
import {
  type CredentialScope,
  DEVICE_EXTENSION_SCOPE,
  type GrantItem,
  type TokenScope,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type AuthPrincipal,
  type AuthSubject,
  type AuthTarget,
  authorize,
  nodePrincipal,
} from '../authorize.js'
import { installPolicy, removePolicy } from './__fixtures__/feature-policy-fixture.js'

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

const VIEWER_SCOPE: CredentialScope = {
  type: 'grants',
  items: [{ kind: 'all-devices' }],
}
const FACES_GRANT: GrantItem = { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' }
/** A person holding `analytics.faces` and one device (7) — its child is 9. */
const FACES_SCOPE: CredentialScope = {
  type: 'grants',
  items: [FACES_GRANT, { kind: 'device', deviceId: 7 }],
}
const ADDON_X: TokenScope = { type: 'addon', target: 'x', access: ['view'] }
const SHARE_5: CredentialScope = {
  type: 'share-view',
  grant: { kind: 'grid-view', deviceIds: [5] },
}

function principal(
  subjectId: string,
  scopes: readonly CredentialScope[],
  interactive: boolean,
): AuthPrincipal {
  return {
    subjectId,
    scopes,
    isAdmin: scopes.some((s) => s === '*'),
    interactive,
  }
}

const ADMIN = principal('admin', ['*'], true)
/** A non-admin person's login session: decided by its grant items. */
const VIEWER = principal('bob', [VIEWER_SCOPE], true)
/** A minted token holding `addon:x [view]`. */
const TOKEN = principal('token:nightly', [ADDON_X], false)
const SHARE = principal('share', [SHARE_5], false)
const NODE = nodePrincipal('agent-1', true)
const NODE_NO_CERT = nodePrincipal('agent-2', false)

const PRINCIPALS: readonly (readonly [string, AuthSubject])[] = [
  ['admin', ADMIN],
  ['viewer', VIEWER],
  ['token', TOKEN],
  ['share', SHARE],
  ['node', NODE],
]

type Outcome = 'ok' | 'ok+share' | 401 | 403

function outcome(subject: AuthSubject, target: AuthTarget): Outcome {
  const verdict = authorize(subject, target)
  if (!verdict.ok) return verdict.status
  return verdict.shareHeaders === null ? 'ok' : 'ok+share'
}

type AddonRouteTarget = Extract<AuthTarget, { kind: 'addon-route' }>

function addonRoute(over: Partial<Omit<AddonRouteTarget, 'kind'>> = {}): AddonRouteTarget {
  return {
    kind: 'addon-route',
    addonId: 'x',
    method: 'GET',
    access: 'authenticated',
    ...over,
  }
}
const ADDON_GET = addonRoute()
const ADDON_VIEWER = addonRoute({ access: 'viewer' })
const ADDON_ADMIN = addonRoute({ access: 'admin' })
const ADDON_PLANE = addonRoute({ share: ['grid-view'] })

/** admin, viewer, token, share, node. */
type Row = readonly [Outcome, Outcome, Outcome, Outcome, Outcome]

const TABLE: readonly (readonly [string, AuthTarget, Row])[] = [
  // A device-scope cap method on the grid-view allowlist, no device named by the share.
  [
    'procedure: snapshot.getSnapshot of device 5',
    { kind: 'procedure', path: 'snapshot.getSnapshot', input: { deviceId: 5 } },
    ['ok', 'ok', 403, 'ok', 403],
  ],
  [
    'procedure: snapshot.getSnapshot of device 6 (outside the share)',
    { kind: 'procedure', path: 'snapshot.getSnapshot', input: { deviceId: 6 } },
    ['ok', 'ok', 403, 403, 403],
  ],
  [
    'procedure: an admin-role cap method',
    { kind: 'procedure', path: 'userManagement.listUsers', input: undefined },
    ['ok', 403, 403, 403, 403],
  ],
  [
    'procedure: a core route pinned authenticated',
    { kind: 'procedure', path: 'auth.me', input: undefined },
    ['ok', 'ok', 'ok', 'ok', 403],
  ],
  [
    'procedure: a core route pinned admin',
    { kind: 'procedure', path: 'auth.listSessions', input: undefined },
    ['ok', 403, 403, 403, 403],
  ],
  [
    'procedure: a route no table names',
    { kind: 'procedure', path: 'madeUp.route', input: undefined },
    ['ok', 403, 403, 403, 403],
  ],
  [
    'admin-tier: an admin-role cap method',
    { kind: 'admin-tier', path: 'userManagement.listUsers' },
    ['ok', 403, 403, 403, 403],
  ],
  [
    'hub-route admin (backup, log export)',
    { kind: 'hub-route', tier: 'admin' },
    ['ok', 403, 403, 403, 403],
  ],
  ['admin-scope (reads the scope set)', { kind: 'admin-scope' }, ['ok', 403, 403, 403, 403]],
  ['upload-route (isAdmin decides)', { kind: 'upload-route' }, ['ok', 403, 403, 403, 403]],
  [
    'hub-route authenticated',
    { kind: 'hub-route', tier: 'authenticated' },
    ['ok', 'ok', 'ok', 403, 403],
  ],
  // A viewer (a person) reaches NO addon route but the `viewer` tier (D1126).
  ['addon-route authenticated', ADDON_GET, ['ok', 403, 'ok', 403, 403]],
  ['addon-route viewer tier', ADDON_VIEWER, ['ok', 'ok', 'ok', 403, 403]],
  ['addon-route admin tier', ADDON_ADMIN, ['ok', 403, 403, 403, 403]],
  ['addon-route data plane opted in to grid-view', ADDON_PLANE, ['ok', 403, 'ok', 'ok+share', 403]],
  [
    'custom-action public',
    { kind: 'custom-action', addonId: 'x', level: 'public' },
    ['ok', 'ok', 'ok', 'ok', 403],
  ],
  [
    'custom-action viewer',
    { kind: 'custom-action', addonId: 'x', level: 'viewer' },
    ['ok', 'ok', 'ok', 'ok', 403],
  ],
  // `protected`: an admin or a non-person principal; a viewer PERSON is refused (D1126).
  [
    'custom-action protected',
    { kind: 'custom-action', addonId: 'x', level: 'protected' },
    ['ok', 403, 'ok', 'ok', 403],
  ],
  [
    'custom-action admin',
    { kind: 'custom-action', addonId: 'x', level: 'admin' },
    ['ok', 403, 403, 403, 403],
  ],
  [
    'mesh-action: an ordinary cap call',
    { kind: 'mesh-action', host: 'hub', action: 'snapshot.addon.getSnapshot' },
    [403, 403, 403, 403, 'ok'],
  ],
  [
    'mesh-action: $process on the hub',
    { kind: 'mesh-action', host: 'hub', action: '$process.start' },
    [403, 403, 403, 403, 403],
  ],
]

describe('authorize: every target x every principal', () => {
  it.each(TABLE)('%s', (_name, target, expected) => {
    expect(PRINCIPALS.map(([, subject]) => outcome(subject, target))).toEqual(expected)
  })
})

describe('authorize: a share principal is forwarded ITS perimeter on a data plane', () => {
  it('writes the kind and the devices the hub forwards', () => {
    expect(authorize(SHARE, ADDON_PLANE)).toMatchObject({
      ok: true,
      projection: 'share',
      shareHeaders: {
        'x-dominevo-share-kind': 'grid-view',
        'x-dominevo-share-devices': '5',
      },
    })
  })

  it('a control route (no share opt-in) refuses it by name', () => {
    expect(authorize(SHARE, ADDON_GET)).toMatchObject({
      ok: false,
      error: 'Share token not accepted here',
    })
  })
})

describe('authorize: the refusals keep their words', () => {
  it('names the grant a token lacks on an addon route', () => {
    expect(authorize(TOKEN, addonRoute({ addonId: 'y' }))).toMatchObject({
      ok: false,
      status: 403,
      error: 'Token scope mismatch',
      reason: 'holds no addon:y[view] grant',
    })
  })

  it('a non-admin custom action refusal reads as before', () => {
    expect(
      authorize(VIEWER, {
        kind: 'custom-action',
        addonId: 'x',
        level: 'admin',
      }),
    ).toMatchObject({ ok: false, reason: 'custom action requires admin' })
  })
})

describe('authorize: the mesh (D857 stays in the transport)', () => {
  const hub = (action: string): AuthTarget => ({
    kind: 'mesh-action',
    host: 'hub',
    action,
  })
  const agent = (action: string): AuthTarget => ({
    kind: 'mesh-action',
    host: 'agent',
    action,
  })

  it('a certified node may ask for what is not forbidden', () => {
    expect(authorize(NODE, hub('$hub.registerNode')).ok).toBe(true)
    expect(authorize(NODE, hub('event:device.updated')).ok).toBe(true)
  })

  it('the hub never serves $process, $node, setLogLevel or its recent events to another node', () => {
    const actions = ['$process.list', '$node.list', '$hub.setLogLevel', '$hub.getRecentEvents']
    for (const action of actions) {
      expect(authorize(NODE, hub(action))).toMatchObject({
        ok: false,
        denial: 'mesh-forbidden-action',
      })
    }
  })

  it('an agent serves $process to the certified hub but never $node', () => {
    expect(authorize(NODE, agent('$process.list')).ok).toBe(true)
    expect(authorize(NODE, agent('$node.list'))).toMatchObject({
      ok: false,
      denial: 'mesh-forbidden-action',
    })
  })

  it('a node without a certificate is refused 401, a forbidden action first', () => {
    expect(authorize(NODE_NO_CERT, hub('snapshot.addon.getSnapshot'))).toMatchObject({
      ok: false,
      status: 401,
      denial: 'mesh-uncertified',
    })
    expect(authorize(NODE_NO_CERT, hub('$process.start'))).toMatchObject({
      denial: 'mesh-forbidden-action',
    })
  })

  it('a node holds no other access, and a person never asks for a mesh action', () => {
    expect(authorize(NODE, { kind: 'hub-route', tier: 'authenticated' }).ok).toBe(false)
    expect(authorize(ADMIN, hub('$hub.registerNode')).ok).toBe(false)
  })
})

describe('upload-route', () => {
  it('an integration principal whose scopes carry * but isAdmin=false is refused', () => {
    const integration: AuthPrincipal = {
      ...principal('oauth:u1', ['*'], false),
      isAdmin: false,
    }
    expect(authorize(integration, { kind: 'upload-route' }).ok).toBe(false)
  })
})

describe('authorize: feature enforcement (planning#921)', () => {
  const FACES = principal('carol', [FACES_SCOPE], true)
  const person = (...items: GrantItem[]): AuthPrincipal =>
    principal('p', [{ type: 'grants', items }], true)
  const call = (path: string): AuthTarget => ({ kind: 'procedure', path, input: undefined })
  const FACE_METHOD = 'faceGallery.auditIdentitySamples'
  const REVOKE_ROOT: GrantItem = { kind: 'feature', featureId: 'app:viewer', effect: 'revoke' }

  it('a feature method is refused without the feature, by a message naming the feature', () => {
    const verdict = authorize(VIEWER, call(FACE_METHOD))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.status).toBe(403)
    expect(verdict.reason).toContain('analytics.faces')
    expect(verdict.reason).not.toContain('administrators')
  })

  it('an admin-only method still says it is for administrators', () => {
    const verdict = authorize(VIEWER, call('userManagement.listUsers'))
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.reason).toContain('administrators')
  })

  it('with the feature the call passes, and its admin tier does too', () => {
    expect(outcome(FACES, call(FACE_METHOD))).toBe('ok')
    expect(outcome(FACES, { kind: 'admin-tier', path: FACE_METHOD })).toBe('ok')
    expect(outcome(VIEWER, { kind: 'admin-tier', path: FACE_METHOD })).toBe(403)
    expect(outcome(FACES, { kind: 'admin-tier', path: 'userManagement.listUsers' })).toBe(403)
  })

  it('a feature does not open a method of another feature', () => {
    expect(outcome(FACES, call('plateGallery.assignPlate'))).toBe(403)
  })

  it('with the app:viewer root revoked the feature no longer holds', () => {
    const rootless = person(FACES_GRANT, REVOKE_ROOT)
    expect(outcome(rootless, call(FACE_METHOD))).toBe(403)
  })

  it('a role override grants every viewer the feature', async () => {
    await installPolicy({ 'analytics.faces': 'grant' })
    expect(outcome(VIEWER, call(FACE_METHOD))).toBe('ok')
  })

  it('a null policy slot means a person holds no feature (fail closed)', () => {
    removePolicy()
    expect(outcome(FACES, call(FACE_METHOD))).toBe(403)
    expect(outcome(FACES, { kind: 'admin-tier', path: FACE_METHOD })).toBe(403)
    expect(outcome(ADMIN, call(FACE_METHOD))).toBe('ok')
  })

  it('device references are checked after the feature, as before', () => {
    const lookup = {
      getType: (id: number): string | null => (id === 7 ? 'camera' : null),
      getLocation: (): string | null => null,
      getAncestors: (): readonly number[] => [],
    }
    const retrain = person(
      { kind: 'feature', featureId: 'analytics.retrain', effect: 'grant' },
      { kind: 'device', deviceId: 7 },
    )
    const withDevice = (deviceId: number): AuthTarget => ({
      kind: 'procedure',
      path: 'pipelineAnalytics.addRetrainFrameFromRecording',
      input: { deviceId },
      lookup,
    })
    expect(outcome(retrain, withDevice(7))).toBe('ok')
    expect(outcome(retrain, withDevice(8))).toBe(403)
    expect(outcome(VIEWER, withDevice(7))).toBe(403)
  })

  it('an addon route needs the feature the route declares; none declared means admin only', () => {
    expect(outcome(FACES, addonRoute({ feature: 'analytics.faces' }))).toBe('ok')
    expect(outcome(VIEWER, addonRoute({ feature: 'analytics.faces' }))).toBe(403)
    expect(outcome(FACES, addonRoute())).toBe(403)
    expect(outcome(FACES, addonRoute({ access: 'admin', feature: 'analytics.faces' }))).toBe(403)
    expect(outcome(ADMIN, addonRoute())).toBe('ok')
    expect(outcome(TOKEN, addonRoute({ feature: 'analytics.faces' }))).toBe('ok')
  })

  it('a custom action needs its feature; none declared means admin or a non-person only', () => {
    const action = (feature?: string): AuthTarget => ({
      kind: 'custom-action',
      addonId: 'x',
      level: 'protected',
      ...(feature !== undefined ? { feature } : {}),
    })
    expect(outcome(FACES, action('analytics.faces'))).toBe('ok')
    expect(outcome(VIEWER, action('analytics.faces'))).toBe(403)
    expect(outcome(FACES, action())).toBe(403)
    expect(outcome(ADMIN, action())).toBe('ok')
    expect(outcome(TOKEN, action())).toBe('ok')
  })

  it('a refused addon route names the feature it needs', () => {
    const verdict = authorize(VIEWER, addonRoute({ feature: 'analytics.faces' }))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.error).toContain('analytics.faces')
    expect(verdict.error).not.toBe('Token scope mismatch')
    expect(verdict.reason).toContain('analytics.faces')
  })

  it('a refused protected custom action names the feature it needs', () => {
    const verdict = authorize(VIEWER, {
      kind: 'custom-action',
      addonId: 'x',
      level: 'protected',
      feature: 'analytics.faces',
    })
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.reason).toContain('analytics.faces')
    expect(verdict.reason).not.toBe('custom action requires admin')
  })

  it('a device item covers the device and its child, not another device; unknown parentage fails closed', () => {
    const parents = new Map<number, readonly number[]>([
      [7, []],
      [9, [7]],
      [8, []],
    ])
    const lookup = {
      getType: (id: number): string | null => (parents.has(id) ? 'camera' : null),
      getLocation: (): string | null => null,
      getAncestors: (id: number): readonly number[] => parents.get(id) ?? [],
    }
    const ask = (deviceId: number): Outcome =>
      outcome(FACES, {
        kind: 'procedure',
        path: 'snapshot.getSnapshot',
        input: { deviceId },
        lookup,
      })
    expect(ask(7)).toBe('ok')
    expect(ask(9)).toBe('ok')
    expect(ask(8)).toBe(403)
    expect(ask(77)).toBe(403)
  })

  it('all-devices covers a device added later', () => {
    const lookup = {
      getType: (): string | null => null,
      getLocation: (): string | null => null,
      getAncestors: (): readonly number[] => [],
    }
    expect(
      outcome(VIEWER, {
        kind: 'procedure',
        path: 'snapshot.getSnapshot',
        input: { deviceId: 12 },
        lookup,
      }),
    ).toBe('ok')
  })
})

describe('authorize: the device remote (device.remote, on by default)', () => {
  const REMOTE_FEATURE = 'device.remote'
  const SENDING = ['remote.sendCommand', 'remote.sendMediaCommand'] as const
  const READING = [
    'mediaPlayerCommands.describe',
    'remote.getAssumedStatus',
    'remote.getLayout',
  ] as const
  const lookup = {
    getType: (id: number): string | null => (id === 7 || id === 8 ? 'media-player' : null),
    getLocation: (): string | null => null,
    getAncestors: (): readonly number[] => [],
  }
  const person = (...items: GrantItem[]): AuthPrincipal =>
    principal('p', [{ type: 'grants', items }], true)
  const on = (path: string, deviceId: number): AuthTarget => ({
    kind: 'procedure',
    path,
    input: { deviceId },
    lookup,
  })
  const DEVICE_7: GrantItem = { kind: 'device', deviceId: 7 }

  it('a person with device access and no explicit grant is allowed (on by default)', () => {
    const p = person(DEVICE_7)
    for (const path of [...SENDING, ...READING]) expect(outcome(p, on(path, 7))).toBe('ok')
  })

  it('the configuration stays admin: a person cannot read or save it', () => {
    const p = person(DEVICE_7)
    for (const path of ['remote.getConfig', 'remote.setConfig']) {
      expect(outcome(p, on(path, 7))).toBe(403)
    }
  })

  it('a revoked feature is refused by a message naming the feature', () => {
    const p = person(DEVICE_7, { kind: 'feature', featureId: REMOTE_FEATURE, effect: 'revoke' })
    for (const path of [...SENDING, ...READING]) {
      const verdict = authorize(p, on(path, 7))
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) expect(verdict.reason).toContain(REMOTE_FEATURE)
    }
  })

  it('the feature does not open a device the person has no access to', () => {
    const p = person(DEVICE_7)
    for (const path of [...SENDING, ...READING]) {
      const verdict = authorize(p, on(path, 8))
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) expect(verdict.reason).toContain('Device 8')
    }
  })

  it('an unknown device (not in the mirror) fails closed even for an ancestor-less person', () => {
    expect(outcome(person(DEVICE_7), on('remote.sendCommand', 99))).toBe(403)
  })

  it('an admin keeps the remote', () => {
    expect(outcome(ADMIN, on('remote.sendCommand', 8))).toBe('ok')
  })
})

describe('a device credential (planning#1285)', () => {
  const DEVICE = principal(
    'device:31',
    [DEVICE_EXTENSION_SCOPE, { type: 'capability', target: 'camera-controls', access: ['view'] }],
    false,
  )
  const DECLARED = addonRoute({ access: 'viewer', deviceExtension: true })

  it('reaches a route that declares deviceExtension', () => {
    expect(outcome(DEVICE, DECLARED)).toBe('ok')
    expect(outcome(DEVICE, addonRoute({ access: 'authenticated', deviceExtension: true }))).toBe(
      'ok',
    )
  })

  it('is refused by a route that does not declare it, whatever the tier', () => {
    expect(outcome(DEVICE, ADDON_GET)).toBe(403)
    expect(outcome(DEVICE, ADDON_VIEWER)).toBe(403)
    expect(outcome(DEVICE, ADDON_ADMIN)).toBe(403)
  })

  it('never reaches an admin route, declared or not', () => {
    expect(outcome(DEVICE, addonRoute({ access: 'admin', deviceExtension: true }))).toBe(403)
  })

  it('the declaration opens nothing for a plain token', () => {
    expect(outcome(TOKEN, DECLARED)).toBe(outcome(TOKEN, ADDON_VIEWER))
  })
})
