/**
 * A person's `app:<addonId>` item reaches the admin-TIER methods labelled `app`
 * for that addon (D1130), through the live router: `protectedProcedure` checks
 * the item and the devices, and `adminProcedure` lets the person pass only on
 * an app it holds.
 *
 * Matrix: app item on/off x device granted/not x a method the item never
 * unlocks (corpus export) x a legacy non-admin principal beside it, which must
 * still meet "Admin required".
 */
import type { GrantItem, UserScope } from '@dominevo/types'
import { buildRoleScopes } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const CAMERA = 3628
const SIREN = 3630
const OTHER_CAMERA = 5000

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === SIREN ? [CAMERA] : []),
  getType: (id) => ([CAMERA, SIREN, OTHER_CAMERA].includes(id) ? 'camera' : null),
  getLocation: () => null,
}

const ANALYTICS: GrantItem = { kind: 'app', addonId: 'pipeline-analytics' }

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

describe('app items through the admin tier', () => {
  const ALL: GrantItem = { kind: 'all-devices' }

  it('face methods: refused without the app item, reached with it', async () => {
    const without = await invokeProcedure(faces, 'assignFace', viewerCtx(), ASSIGN)
    expect(without.ok).toBe(false)
    if (!without.ok) {
      expect(without.code).toBe('FORBIDDEN')
      expect(without.message).toContain("'pipeline-analytics' app")
    }
    expect(await invokeProcedure(faces, 'assignFace', viewerCtx([ALL, ANALYTICS]), ASSIGN)).toEqual(
      {
        ok: true,
        value: undefined,
      },
    )
  })

  it("another addon's app item never reaches these methods", async () => {
    const other = viewerCtx([ALL, { kind: 'app', addonId: 'media-library' }])
    expect((await invokeProcedure(plates, 'deletePlate', other, { plateId: 'p1' })).ok).toBe(false)
    expect(
      (await invokeProcedure(plates, 'deletePlate', viewerCtx([ALL, ANALYTICS]), { plateId: 'p1' }))
        .ok,
    ).toBe(true)
  })

  it('scenes: the app item is still limited to the granted devices', async () => {
    const ctx = viewerCtx([{ kind: 'device', deviceId: OTHER_CAMERA }, ANALYTICS])
    expect(
      (await invokeProcedure(scenes, 'recheckNow', ctx, { deviceId: OTHER_CAMERA, monitorId: 'm' }))
        .ok,
    ).toBe(true)
    const blocked = await invokeProcedure(scenes, 'recheckNow', ctx, {
      deviceId: CAMERA,
      monitorId: 'm',
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.message).toContain('outside')
  })

  it('retrain: staging is reached, the corpus export stays admin', async () => {
    const ctx = viewerCtx([ALL, ANALYTICS])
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
