import { describe, expect, it } from 'vitest'
import {
  appRootId,
  type FeatureCatalog,
  type FeatureCatalogEntry,
  FeatureCatalogEntrySchema,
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

describe('FeatureCatalogEntrySchema', () => {
  const base = { app: 'a', label: label('l'), defaultRoles: ['viewer'], addonId: 'x' }

  it('a feature entry needs a dotted id', () => {
    expect(
      FeatureCatalogEntrySchema.safeParse({ ...base, kind: 'feature', id: 'a.b' }).success,
    ).toBe(true)
    expect(
      FeatureCatalogEntrySchema.safeParse({ ...base, kind: 'feature', id: 'nodot' }).success,
    ).toBe(false)
    expect(
      FeatureCatalogEntrySchema.safeParse({ ...base, kind: 'feature', id: 'app:a' }).success,
    ).toBe(false)
  })

  it('an app-root entry must be app:<id>', () => {
    expect(
      FeatureCatalogEntrySchema.safeParse({ ...base, kind: 'app-root', id: 'app:a' }).success,
    ).toBe(true)
    expect(
      FeatureCatalogEntrySchema.safeParse({ ...base, kind: 'app-root', id: 'a.b' }).success,
    ).toBe(false)
  })
})

describe('resolveEffectiveFeatures: a person limited to what was picked for them', () => {
  const ONLY: GrantItem = { kind: 'only-granted-features' }
  const root = (app: string): FeatureCatalogEntry => ({
    id: appRootId(app),
    app,
    label: label(`app.${app}`),
    defaultRoles: ['admin', 'viewer'],
    kind: 'app-root',
    addonId: `${app}-addon`,
  })
  const feature = (id: string, app: string): FeatureCatalogEntry => ({
    id,
    app,
    label: label(id),
    defaultRoles: ['admin', 'viewer'],
    kind: 'feature',
    addonId: `${app}-addon`,
  })
  const catalog: FeatureCatalog = [...CATALOG, root('media'), feature('media.library', 'media')]
  const held = (items: GrantItem[], roleOverrides: RoleOverrides = {}, over = catalog) =>
    [...resolveEffectiveFeatures({ catalog: over, roleOverrides, access: viewer(items) })].sort()

  it('holds nothing that was not granted to them by name, whatever an app offers viewers', () => {
    expect(held([ONLY])).toEqual([])
    expect(held([ONLY, fx('app:media', 'grant'), fx('media.library', 'grant')])).toEqual([
      'app:media',
      'media.library',
    ])
  })

  it('does not get a function of a picked app that was not picked itself', () => {
    expect(held([ONLY, fx('app:media', 'grant')])).toEqual(['app:media'])
  })

  it('does not get a function whose app was not picked', () => {
    expect(held([ONLY, fx('media.library', 'grant')])).toEqual([])
  })

  it('does not get an app or a function that joins the catalog later', () => {
    const items = [ONLY, fx('app:media', 'grant'), fx('media.library', 'grant')]
    const later: FeatureCatalog = [...catalog, root('games'), feature('media.requests', 'media')]
    expect(held(items, {}, later)).toEqual(['app:media', 'media.library'])
  })

  it('is not widened by what the viewer role grants', () => {
    expect(held([ONLY], { 'analytics.faces': 'grant', 'app:viewer': 'grant' })).toEqual([])
  })

  it('leaves a person without the limit exactly as before', () => {
    expect(held([])).toEqual(['app:media', 'app:viewer', 'media.library'])
    expect(held([fx('app:media', 'revoke')])).toEqual(['app:viewer'])
  })
})
