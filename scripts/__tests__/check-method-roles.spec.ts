/**
 * D1130 guards: every method's person role is legal and pinned, and the viewer
 * app's calls are reachable by a person in the section that makes them.
 */
import { describe, expect, it } from 'vitest'
import type { MethodAccessRecord } from '../../packages/types/src/generated/method-access-map.js'
import type { FeatureCatalogDeclaration } from '../../packages/types/src/generated/feature-catalog.js'
import {
  adminAuthRoleViolations,
  type RoleGuardInput,
  roleViolations,
} from '../check-method-roles.ts'
import { extractCalls, refusedCalls } from '../check-viewer-calls-allowed.ts'

describe('check-method-roles', () => {
  it('the current labels have no violation', () => {
    expect(roleViolations()).toEqual([])
  })
})

describe('check-method-roles: features (planning#921)', () => {
  const rec = (over: Partial<MethodAccessRecord>): MethodAccessRecord => ({
    capName: 'face-gallery',
    capScope: 'system',
    addonId: null,
    access: 'view',
    role: 'feature',
    featureId: 'analytics.faces',
    ...over,
  })
  const decl = (id: string, capName: string): FeatureCatalogDeclaration => ({
    id,
    app: 'viewer',
    label: { key: id, fallback: id },
    defaultRoles: ['admin'],
    capName,
  })
  const input = (
    map: Record<string, MethodAccessRecord>,
    features: readonly FeatureCatalogDeclaration[],
  ): RoleGuardInput => ({ map, features })

  it('accepts a method naming a declared feature', () => {
    const v = roleViolations(
      input({ 'faceGallery.a': rec({}) }, [decl('analytics.faces', 'face-gallery')]),
    )
    expect(v).toEqual([])
  })

  it('refuses a method naming an undeclared feature, with path and id', () => {
    const v = roleViolations(input({ 'faceGallery.a': rec({ featureId: 'nope.x' }) }, []))
    expect(v).toHaveLength(1)
    expect(v[0]?.path).toBe('faceGallery.a')
    expect(v[0]?.reason).toContain('nope.x')
  })

  it('refuses one feature id declared by two caps', () => {
    const v = roleViolations(
      input({}, [
        decl('analytics.faces', 'face-gallery'),
        decl('analytics.faces', 'plate-gallery'),
      ]),
    )
    expect(v).toHaveLength(1)
    expect(v[0]?.reason).toContain('analytics.faces')
  })

  it("refuses a 'feature' role that carries no feature id", () => {
    const v = roleViolations(input({ 'faceGallery.a': rec({ featureId: null }) }, []))
    expect(v).toHaveLength(1)
  })
})

describe('check-method-roles: admin-tier methods', () => {
  const cap = (auth: 'admin' | 'protected', role?: 'baseline' | 'device' | 'admin') => [
    {
      name: 'demo-cap',
      scope: 'system' as const,
      methods: { run: { auth, ...(role === undefined ? {} : { role }) } },
    },
  ]

  it('every admin method of every capability is an admin or feature method', () => {
    expect(adminAuthRoleViolations()).toEqual([])
  })

  it.each(['baseline', 'device'] as const)('refuses an admin method labelled %s', (role) => {
    const v = adminAuthRoleViolations(cap('admin', role), {})
    expect(v.map((x) => x.path)).toEqual(['demoCap.run'])
    expect(v[0]?.reason).toContain(role)
  })

  it('accepts an unlabelled admin method and a protected baseline one', () => {
    expect(adminAuthRoleViolations(cap('admin'), {})).toEqual([])
    expect(adminAuthRoleViolations(cap('protected', 'baseline'), {})).toEqual([])
  })

  it('accepts a listed exception, and refuses one that names nothing', () => {
    expect(adminAuthRoleViolations(cap('admin', 'baseline'), { 'demoCap.run': 'why' })).toEqual([])
    const v = adminAuthRoleViolations(cap('admin'), { 'demoCap.run': 'why' })
    expect(v.map((x) => x.path)).toEqual(['demoCap.run'])
  })
})

describe('check-viewer-calls-allowed', () => {
  it('extracts helper calls (multi-line, generic first arg), typed-client calls and addons.custom', () => {
    const src = [
      'await capQuery(',
      '  system.trpcClient as unknown as Record<string, unknown>,',
      "  'deviceManager',",
      "  'listAll',",
      '  {},',
      ')',
      'await client.turnProvider.getTurnServers.query()',
      'const fn = (client.addons as Record<string, unknown> | null)?.custom',
      "await capQuery(c, 'notACap', 'nope')",
    ].join('\n')
    expect(extractCalls(src, 'data/x.ts').map((c) => c.path)).toEqual([
      'deviceManager.listAll',
      'turnProvider.getTurnServers',
      'addons.custom',
    ])
  })

  it('a baseline file may call viewer methods only', () => {
    const refused = refusedCalls([
      { path: 'deviceManager.listAll', file: 'data/use-cameras.ts' },
      { path: 'userManagement.listUsers', file: 'data/use-cameras.ts' },
      { path: 'faceGallery.listRecentFaces', file: 'data/use-cameras.ts' },
    ])
    expect(refused.map((r) => r.call.path)).toEqual([
      'userManagement.listUsers',
      'faceGallery.listRecentFaces',
    ])
  })

  it("an app section may call its own addon's methods, not another's", () => {
    const refused = refusedCalls([
      {
        path: 'faceGallery.listRecentFaces',
        file: 'screens/faces/FaceReviewScreen.tsx',
      },
      {
        path: 'mediaLibrary.getItem',
        file: 'screens/faces/FaceReviewScreen.tsx',
      },
    ])
    expect(refused.map((r) => `${r.call.path} ${r.section}`)).toEqual([
      'mediaLibrary.getItem feature:analytics.faces',
    ])
  })

  it('a gated app call in a baseline file passes for its own addon only', () => {
    const file = 'components/camera/theater/detail/use-face-info.ts'
    expect(refusedCalls([{ path: 'faceGallery.assignFace', file }])).toEqual([])
    expect(refusedCalls([{ path: 'mediaLibrary.getItem', file }]).map((r) => r.call.path)).toEqual([
      'mediaLibrary.getItem',
    ])
  })

  it('an admin section is not checked', () => {
    expect(refusedCalls([{ path: 'userManagement.listUsers', file: 'data/use-users.ts' }])).toEqual(
      [],
    )
  })
})
