import { describe, expect, it } from 'vitest'
import type { FeatureCatalogEntry, GrantItem } from '@dominevo/types'
import {
  featureItemsOf,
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
})
