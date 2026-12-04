import { describe, expect, it } from 'vitest'
import {
  appRootId,
  type FeatureCatalog,
  FeatureDeclarationSchema,
  holdsFeature,
  type RoleOverrides,
  resolveEffectiveFeatures,
} from '../features.js'
import { type GrantItem, grantsHoldApp, grantsHoldRole, type UserAccess } from '../user-access.js'

const label = (key: string) => ({ key, fallback: key })

const CATALOG: FeatureCatalog = [
  {
    id: appRootId('viewer'),
    app: 'viewer',
    label: label('app.viewer'),
    defaultRoles: ['admin', 'viewer'],
    kind: 'app-root',
    addonId: 'viewer-addon',
  },
  {
    id: 'analytics.faces',
    app: 'viewer',
    label: label('faces'),
    defaultRoles: ['admin'],
    kind: 'feature',
    addonId: 'faces-addon',
  },
]

const viewer = (items: GrantItem[]): UserAccess => ({ kind: 'grants', items })
const fx = (featureId: string, effect: 'grant' | 'revoke'): GrantItem => ({
  kind: 'feature',
  featureId,
  effect,
})
const resolve = (access: UserAccess, roleOverrides: RoleOverrides = {}) =>
  resolveEffectiveFeatures({ catalog: CATALOG, roleOverrides, access })

describe('resolveEffectiveFeatures', () => {
  it('admin holds every catalog id', () => {
    expect([...resolve({ kind: 'admin' })].sort()).toEqual(['analytics.faces', 'app:viewer'])
  })

  it('an admin cannot carry a revoke: the type has no items, and a role revoke is ignored', () => {
    // @ts-expect-error UserAccess admin has no `items`: a stored revoke cannot ride on an admin.
    const impossible: UserAccess = { kind: 'admin', items: [fx('analytics.faces', 'revoke')] }
    expect(impossible.kind).toBe('admin')
    const set = resolve({ kind: 'admin' }, { 'analytics.faces': 'revoke', 'app:viewer': 'revoke' })
    expect([...set].sort()).toEqual(['analytics.faces', 'app:viewer'])
  })

  it('a feature whose default includes viewer is held by default', () => {
    const catalog: FeatureCatalog = [
      ...CATALOG,
      {
        id: 'media.library',
        app: 'viewer',
        label: label('media'),
        defaultRoles: ['admin', 'viewer'],
        kind: 'feature',
        addonId: 'media-addon',
      },
    ]
    const set = resolveEffectiveFeatures({
      catalog,
      roleOverrides: {},
      access: viewer([]),
    })
    expect([...set].sort()).toEqual(['app:viewer', 'media.library'])
  })

  it('a role override revoke removes a viewer-default feature', () => {
    const catalog: FeatureCatalog = [
      ...CATALOG,
      {
        id: 'media.library',
        app: 'viewer',
        label: label('media'),
        defaultRoles: ['admin', 'viewer'],
        kind: 'feature',
        addonId: 'media-addon',
      },
    ]
    const set = resolveEffectiveFeatures({
      catalog,
      roleOverrides: { 'media.library': 'revoke' },
      access: viewer([]),
    })
    expect(set.has('media.library')).toBe(false)
  })

  it("grantsHoldRole fails closed for 'feature' whatever the items", () => {
    expect(grantsHoldRole([fx('analytics.faces', 'grant')], 'feature', null)).toBe(false)
  })

  it('an old app / device item still resolves unchanged', () => {
    const items: GrantItem[] = [
      { kind: 'app', addonId: 'pipeline-analytics' },
      { kind: 'device', deviceId: 7 },
    ]
    expect([...resolve(viewer(items))]).toEqual(['app:viewer'])
    expect(grantsHoldApp(items, 'pipeline-analytics')).toBe(true)
    expect(grantsHoldRole(items, 'app', 'pipeline-analytics')).toBe(true)
    expect(grantsHoldRole(items, 'app', 'other')).toBe(false)
  })

  it('viewer gets addon defaults only', () => {
    expect([...resolve(viewer([]))]).toEqual(['app:viewer'])
  })

  it('role override grants', () => {
    expect(resolve(viewer([]), { 'analytics.faces': 'grant' }).has('analytics.faces')).toBe(true)
  })

  it('user wins over role override', () => {
    expect(
      resolve(viewer([fx('analytics.faces', 'revoke')]), { 'analytics.faces': 'grant' }).has(
        'analytics.faces',
      ),
    ).toBe(false)
    expect(
      resolve(viewer([fx('analytics.faces', 'grant')]), { 'analytics.faces': 'revoke' }).has(
        'analytics.faces',
      ),
    ).toBe(true)
  })

  it('root gate: a revoked app root drops its features', () => {
    const set = resolve(viewer([fx('app:viewer', 'revoke'), fx('analytics.faces', 'grant')]))
    expect(set.size).toBe(0)
  })

  it('unknown ids are ignored', () => {
    const set = resolve(viewer([fx('ghost.x', 'grant')]), { 'ghost.y': 'grant' })
    expect([...set]).toEqual(['app:viewer'])
  })

  it('holdsFeature reads the set', () => {
    expect(holdsFeature(new Set(['a.b']), 'a.b')).toBe(true)
    expect(holdsFeature(new Set(['a.b']), 'a.c')).toBe(false)
  })
})

describe('FeatureDeclarationSchema', () => {
  it('requires a dotted id', () => {
    const base = { app: 'a', label: label('l'), defaultRoles: ['viewer'] }
    expect(FeatureDeclarationSchema.safeParse({ ...base, id: 'nodot' }).success).toBe(false)
    expect(FeatureDeclarationSchema.safeParse({ ...base, id: 'a.b' }).success).toBe(true)
  })
})
