import { describe, expect, it } from 'vitest'
import {
  appRootId,
  type FeatureCatalog,
  FeatureDeclarationSchema,
  holdsFeature,
  type RoleOverrides,
  resolveEffectiveFeatures,
} from '../features.js'
import type { GrantItem, UserAccess } from '../user-access.js'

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
  it('admin holds every catalog id, user revokes ignored', () => {
    expect([...resolve({ kind: 'admin' })].sort()).toEqual(['analytics.faces', 'app:viewer'])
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
