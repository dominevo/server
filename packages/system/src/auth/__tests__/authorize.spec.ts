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
import type { CredentialScope, TokenScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type AuthPrincipal,
  type AuthSubject,
  type AuthTarget,
  authorize,
  nodePrincipal,
} from '../authorize.js'

const VIEWER_SCOPE: CredentialScope = {
  type: 'grants',
  items: [{ kind: 'all-devices' }],
}
/** A person holding the `app:x` item and one device (7) — its child is 9. */
const APP_X_SCOPE: CredentialScope = {
  type: 'grants',
  items: [
    { kind: 'app', addonId: 'x' },
    { kind: 'device', deviceId: 7 },
  ],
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

  it('the hub never serves $process, $node or setLogLevel to another node', () => {
    for (const action of ['$process.list', '$node.list', '$hub.setLogLevel']) {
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

describe('authorize: grant items (D1130)', () => {
  const APP_X = principal('carol', [APP_X_SCOPE], true)
  const customAction = (addonId: string, level: 'protected' | 'admin'): AuthTarget => ({
    kind: 'custom-action',
    addonId,
    level,
  })

  it('an app item reaches the addon user routes, never another addon or its admin tier', () => {
    expect(outcome(APP_X, addonRoute())).toBe('ok')
    expect(outcome(APP_X, addonRoute({ method: 'POST' }))).toBe('ok')
    expect(outcome(APP_X, addonRoute({ addonId: 'y' }))).toBe(403)
    expect(outcome(APP_X, ADDON_ADMIN)).toBe(403)
  })

  it('an app item reaches the protected custom actions of its addon, not admin ones or another addon', () => {
    expect(outcome(APP_X, customAction('x', 'protected'))).toBe('ok')
    expect(outcome(APP_X, customAction('y', 'protected'))).toBe(403)
    expect(outcome(APP_X, customAction('x', 'admin'))).toBe(403)
  })

  it('an app item opens the app-role cap methods of its addon only', () => {
    const analytics = principal(
      'dan',
      [
        {
          type: 'grants',
          items: [{ kind: 'app', addonId: 'pipeline-analytics' }],
        },
      ],
      true,
    )
    const call = (path: string): AuthTarget => ({
      kind: 'procedure',
      path,
      input: undefined,
    })
    expect(outcome(analytics, call('faceGallery.auditIdentitySamples'))).toBe('ok')
    expect(outcome(VIEWER, call('faceGallery.auditIdentitySamples'))).toBe(403)
    expect(
      outcome(analytics, {
        kind: 'admin-tier',
        path: 'faceGallery.auditIdentitySamples',
      }),
    ).toBe('ok')
    expect(
      outcome(analytics, {
        kind: 'admin-tier',
        path: 'userManagement.listUsers',
      }),
    ).toBe(403)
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
      outcome(APP_X, {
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
