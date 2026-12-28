/**
 * A person's feature grant reaches the admin-TIER methods labelled with that
 * feature (planning#921), through the live router: `protectedProcedure` checks
 * the feature and the devices, and `adminProcedure` lets the person pass only
 * on a feature it holds.
 *
 * Matrix: feature on/off x device granted/not x a method the feature never
 * unlocks (corpus export) x its app root revoked x a legacy non-admin
 * principal beside it, which must still meet "Admin required".
 */
import type { GrantItem, UserScope } from '@dominevo/types'
import { buildRoleScopes } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const CAMERA = 3628
const SIREN = 3630
const OTHER_CAMERA = 5000

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === SIREN ? [CAMERA] : []),
  getType: (id) => ([CAMERA, SIREN, OTHER_CAMERA].includes(id) ? 'camera' : null),
  getLocation: () => null,
}

const feat = (featureId: string): GrantItem => ({ kind: 'feature', featureId, effect: 'grant' })
const FACES = feat('analytics.faces')
const PLATES = feat('analytics.plates')
const SCENES = feat('analytics.scenes')
const RETRAIN = feat('analytics.retrain')

function viewerCtx(items: readonly GrantItem[] = [{ kind: 'all-devices' }]): TrpcContext {
  const scopes: readonly UserScope[] = [{ type: 'grants', items: [...items] }]
  return { ...makeCtx('user', { scopes: [...scopes] }), deviceScopeLookup: lookup }
}

/** Answers every method with what its output schema accepts. */
function provider(): Readonly<Record<string, () => Promise<unknown>>> {
  return new Proxy(
    {},
    {
      get: (_t, name) => async () =>
        name === 'deselectRetrainFrame' ? { removed: false, removedAnnotations: 0 } : undefined,
    },
  )
}

const faces = buildMountedCapRouterForTest('face-gallery', () => provider())
const plates = buildMountedCapRouterForTest('plate-gallery', () => provider())
const scenes = buildMountedCapRouterForTest('scene-monitor', () => provider())
const analytics = buildMountedCapRouterForTest('pipeline-analytics', () => provider())

const ASSIGN = { faceId: 'f1', identityId: 'i1' }

describe('feature grants through the admin tier', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  const ALL: GrantItem = { kind: 'all-devices' }

  it('face methods: refused without the feature (naming it), reached with it', async () => {
    const without = await invokeProcedure(faces, 'assignFace', viewerCtx(), ASSIGN)
    expect(without.ok).toBe(false)
    if (!without.ok) {
      expect(without.code).toBe('FORBIDDEN')
      expect(without.message).toContain("'analytics.faces' feature")
    }
    expect(await invokeProcedure(faces, 'assignFace', viewerCtx([ALL, FACES]), ASSIGN)).toEqual({
      ok: true,
      value: undefined,
    })
  })

  it('another feature never reaches these methods', async () => {
    const other = viewerCtx([ALL, FACES])
    expect((await invokeProcedure(plates, 'deletePlate', other, { plateId: 'p1' })).ok).toBe(false)
    expect(
      (await invokeProcedure(plates, 'deletePlate', viewerCtx([ALL, PLATES]), { plateId: 'p1' }))
        .ok,
    ).toBe(true)
  })

  it('the app root revoked refuses a feature the person otherwise holds', async () => {
    const root: GrantItem = { kind: 'feature', featureId: 'app:viewer', effect: 'revoke' }
    expect((await invokeProcedure(faces, 'assignFace', viewerCtx([ALL, FACES]), ASSIGN)).ok).toBe(
      true,
    )
    const refused = await invokeProcedure(
      faces,
      'assignFace',
      viewerCtx([ALL, FACES, root]),
      ASSIGN,
    )
    expect(refused.ok).toBe(false)
  })

  it('scenes: the feature is still limited to the granted devices', async () => {
    const ctx = viewerCtx([{ kind: 'device', deviceId: OTHER_CAMERA }, SCENES])
    expect(
      (await invokeProcedure(scenes, 'recheckNow', ctx, { deviceId: OTHER_CAMERA, monitorId: 'm' }))
        .ok,
    ).toBe(true)
    const blocked = await invokeProcedure(scenes, 'recheckNow', ctx, {
      deviceId: CAMERA,
      monitorId: 'm',
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.message).toBe(`Device ${CAMERA} is not shared with this user`)
  })

  it('retrain: staging is reached, the corpus export stays admin', async () => {
    const ctx = viewerCtx([ALL, RETRAIN])
    const staged = await invokeProcedure(analytics, 'deselectRetrainFrame', ctx, {
      deviceId: OTHER_CAMERA,
      frameId: 'x',
    })
    expect(staged.ok).toBe(true)
    const exported = await invokeProcedure(analytics, 'getRetrainExportUrl', ctx, {})
    expect(exported.ok).toBe(false)
    if (!exported.ok) expect(exported.code).toBe('FORBIDDEN')
  })

  it('a legacy non-admin grant still meets "Admin required" on the same methods', async () => {
    const legacy: TrpcContext = {
      ...makeCtx('user', {
        scopes: buildRoleScopes({
          roleId: 'manager',
          selector: { kind: 'all' },
          includeLinked: true,
        }),
      }),
      deviceScopeLookup: lookup,
    }
    const r = await invokeProcedure(faces, 'assignFace', legacy, ASSIGN)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toBe('Admin required')
  })
})
