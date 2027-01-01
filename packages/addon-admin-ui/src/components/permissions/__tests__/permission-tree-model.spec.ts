import { describe, expect, it } from 'vitest'
import type { FeatureCatalogEntry, GrantItem } from '@dominevo/types'
import {
  buildGroups,
  featureItemsOf,
  isOn,
  overridesOfItems,
  shownChangedCount,
  withChoice,
  withFeatureChoice,
} from '../permission-tree-model'

describe('permission-tree-model', () => {
  it('counts only the overrides the tree shows', () => {
    const catalog: FeatureCatalogEntry[] = [
      {
        kind: 'feature',
        id: 'a.b',
        app: 'x',
        addonId: 'x',
        label: { key: 'k', fallback: 'A' },
        defaultRoles: ['admin'],
      },
    ]
    expect(shownChangedCount({ 'a.b': 'grant', 'gone.addon': 'revoke' }, catalog)).toBe(1)
  })

  it('Default removes the override, a pick sets it', () => {
    expect(withChoice({}, 'a.b', 'grant')).toEqual({ 'a.b': 'grant' })
    expect(withChoice({ 'a.b': 'grant', 'c.d': 'revoke' }, 'a.b', 'default')).toEqual({
      'c.d': 'revoke',
    })
  })

  it('a choice change keeps every other item, in order, including unknown ids', () => {
    const items: readonly GrantItem[] = [
      { kind: 'all-devices' },
      { kind: 'feature', featureId: 'gone.addon', effect: 'revoke' },
      { kind: 'device', deviceId: 4 },
      { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
    ]
    const next = withFeatureChoice(items, 'media.library', 'grant')
    expect(next.slice(0, 4)).toEqual(items)
    expect(featureItemsOf(next)).toHaveLength(3)
    expect(overridesOfItems(next)).toEqual({
      'gone.addon': 'revoke',
      'analytics.faces': 'grant',
      'media.library': 'grant',
    })
  })

  describe('a person limited to what is granted by name', () => {
    const entry = (id: string, kind: 'app-root' | 'feature'): FeatureCatalogEntry => ({
      kind,
      id,
      app: 'media',
      addonId: 'media-library',
      label: { key: 'k', fallback: id },
      defaultRoles: ['admin', 'viewer'],
    })
    const catalog = [entry('app:media', 'app-root'), entry('media.library', 'feature')]
    const roleGrants = { 'media.library': 'grant' } as const

    it('a row nobody touched is off, whatever the role or the declaration gives', () => {
      const [group] = buildGroups(catalog, roleGrants, true)
      expect(group?.root?.defaultOn).toBe(false)
      expect(group?.features.map((row) => row.defaultOn)).toEqual([false])
      expect(group?.root !== null && group?.root !== undefined && isOn(group.root, {})).toBe(false)
    })

    it('a row granted by name is on', () => {
      const [group] = buildGroups(catalog, roleGrants, true)
      const root = group?.root
      expect(root !== null && root !== undefined && isOn(root, { 'app:media': 'grant' })).toBe(true)
    })

    it('without the limit the same rows follow the role and the declaration', () => {
      const [group] = buildGroups(catalog, roleGrants)
      expect(group?.root?.defaultOn).toBe(true)
      expect(group?.features.map((row) => row.defaultOn)).toEqual([true])
    })
  })
})
