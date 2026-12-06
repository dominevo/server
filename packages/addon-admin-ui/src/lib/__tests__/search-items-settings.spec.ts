import type { SettingsIndexEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { filterSearchItems, type SearchItem } from '../global-search'
import { buildSettingsSearchItems, type SettingsPageLabels } from '../search-items-settings'
import { resolveSettingsSurface } from '../settings-surface'

const LABELS: SettingsPageLabels = {
  system: 'System settings',
  authentication: 'Authentication',
  'local-access': 'Local access',
  notifications: 'Notifications',
  history: 'History',
  cluster: 'Cluster settings',
  'cluster-roles': 'Roles & nodes',
  nodes: 'Nodes',
  addons: 'Addon settings',
}

function entry(over: Partial<SettingsIndexEntry>): SettingsIndexEntry {
  return {
    addonId: 'some-addon',
    cap: 'some-cap',
    scope: 'device-defaults',
    sectionId: 'general',
    section: { title: 'General' },
    label: 'General',
    ...over,
  }
}

describe('buildSettingsSearchItems', () => {
  it('ranks a label hit above a description hit, even a weak label hit', () => {
    const entries = [
      entry({ fieldKey: 'a', label: 'Retention', description: 'How long the timeout lasts' }),
      entry({ fieldKey: 'b', label: 'Connection timeout', description: 'Seconds to wait' }),
      // A fuzzy-only label hit (subsequence), which `searchRank` scores worse than a substring.
      entry({ fieldKey: 'c', label: 'Time to output', description: 'unrelated' }),
    ]
    const { groups } = filterSearchItems(buildSettingsSearchItems(entries, LABELS), 'timeout')
    const labels = groups.flatMap((g) => g.items.map((i) => i.label))
    expect(labels[0]).toBe('Connection timeout')
    expect(labels.indexOf('Connection timeout')).toBeLessThan(labels.indexOf('Retention'))
  })

  it('finds a setting by its description only when the name did not match', () => {
    const items = buildSettingsSearchItems(
      [entry({ fieldKey: 'a', label: 'Retention', description: 'Days to keep clips' })],
      LABELS,
    )
    expect(filterSearchItems(items, 'keep clips').groups).toHaveLength(1)
    expect(filterSearchItems(items, 'zzzz').groups).toHaveLength(0)
  })

  it('reads page > section in the subtitle and deep-links section and field', () => {
    const [item] = buildSettingsSearchItems(
      [
        entry({
          addonId: 'system-config',
          cap: 'bootstrap',
          scope: 'bootstrap',
          sectionId: 'server',
          section: { title: 'Server' },
          fieldKey: 'server.name',
          label: 'Server name',
        }),
      ],
      LABELS,
    )
    expect(item?.subtitle).toBe('System settings › Server')
    expect(item?.path).toBe('/system/settings?section=server&field=server.name')
  })
})

describe('settings in the shared result cap', () => {
  it('never push other domains out: settings come last under the cap', () => {
    const others: SearchItem[] = ['automation', 'script', 'scheduler', 'integration'].map(
      (domain) => ({
        key: `o:${domain}`,
        domain: domain as SearchItem['domain'],
        label: `door ${domain}`,
        path: '/x',
      }),
    )
    const settings = buildSettingsSearchItems(
      Array.from({ length: 10 }, (_, i) =>
        entry({ fieldKey: `f${i}`, label: `door setting ${i}` }),
      ),
      LABELS,
    )
    const { groups } = filterSearchItems([...settings, ...others], 'door', 4)
    expect(groups.flatMap((g) => g.items.map((i) => i.domain)).sort()).toEqual([
      'automation',
      'integration',
      'scheduler',
      'script',
    ])
  })
})

describe('section ownership on the addon fallback', () => {
  it('drops a second cap that repeats a section id the dialog shows once', () => {
    const items = buildSettingsSearchItems(
      [
        entry({ addonId: 'x', cap: 'one', scope: 'cluster', fieldKey: 'a', label: 'Alpha' }),
        entry({ addonId: 'x', cap: 'two', scope: 'cluster', fieldKey: 'b', label: 'Beta' }),
        entry({ addonId: 'x', cap: 'one', scope: 'cluster', fieldKey: 'c', label: 'Gamma' }),
      ],
      LABELS,
    )
    expect(items.map((i) => i.label)).toEqual(['Alpha', 'Gamma'])
  })
})

describe('resolveSettingsSurface', () => {
  it('sends the sign-in policy to Authentication and other bootstrap sections to Settings', () => {
    const base = { addonId: 'system-config', cap: 'bootstrap', scope: 'bootstrap' }
    expect(resolveSettingsSurface(entry({ ...base, sectionId: 'system-config-auth' })).path).toBe(
      '/system/access?tab=authentication',
    )
    expect(resolveSettingsSurface(entry({ ...base, sectionId: 'server' })).path).toBe(
      '/system/settings',
    )
  })

  it('uses the page the cluster claims name, and falls back to the addon dialog otherwise', () => {
    // A cluster setting a feature page also draws lands on Addon settings, which draws them all.
    const claimed = resolveSettingsSurface(
      entry({ addonId: 'device-history', cap: 'device-history', scope: 'cluster' }),
    )
    expect(claimed).toEqual({
      page: 'addons',
      path: '/system/addons?tab=settings&addon=device-history',
      fallback: true,
    })
    const unclaimed = resolveSettingsSurface(entry({ addonId: 'mystery', scope: 'node' }))
    expect(unclaimed).toEqual({
      page: 'addons',
      path: '/system/addons?addon=mystery',
      fallback: true,
    })
  })

  it('routes an unclaimed cluster field to System -> Addon settings, scrolled to the field', () => {
    const [item] = buildSettingsSearchItems(
      [
        entry({
          addonId: 'media-library',
          cap: 'media-library',
          scope: 'cluster',
          sectionId: 'tmdb',
          fieldKey: 'tmdbAccessToken',
          label: 'TMDB access token',
        }),
      ],
      LABELS,
    )
    expect(item?.path).toBe(
      '/system/addons?tab=settings&addon=media-library&section=tmdb&field=tmdbAccessToken',
    )
  })

  it('keeps local-network on Network -> Local access whatever its scope', () => {
    for (const scope of ['node', 'cluster']) {
      const s = resolveSettingsSurface(
        entry({ addonId: 'local-network', cap: 'local-network', scope }),
      )
      expect(s.page).toBe('local-access')
      expect(s.path).toBe('/system/network?tab=local-access')
    }
  })

  it('draws local-network node settings on Network -> Local access', () => {
    const s = resolveSettingsSurface(
      entry({ addonId: 'local-network', cap: 'local-network', scope: 'node' }),
    )
    expect(s.path).toBe('/system/network?tab=local-access')
  })
})
