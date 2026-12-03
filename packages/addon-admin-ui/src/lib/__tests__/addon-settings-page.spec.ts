import type { SettingsIndexEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { addonsWithClusterSettings, selectedAddonOf } from '../addon-settings-page'

function entry(over: Partial<SettingsIndexEntry>): SettingsIndexEntry {
  return {
    addonId: 'some-addon',
    cap: 'some-cap',
    scope: 'cluster',
    sectionId: 'general',
    section: { title: 'General' },
    label: 'General',
    ...over,
  }
}

describe('addonsWithClusterSettings', () => {
  it('lists every addon with a cluster setting, claimed by a feature page or not', () => {
    const ids = addonsWithClusterSettings([
      entry({ addonId: 'zeta' }),
      entry({ addonId: 'alpha', fieldKey: 'a', label: 'A' }),
      entry({ addonId: 'alpha', fieldKey: 'b', label: 'B' }),
      // per-node and per-device scopes are not cluster settings
      entry({ addonId: 'node-only', scope: 'node' }),
      entry({ addonId: 'device-only', scope: 'device-defaults' }),
      // the system-config form has its own pages
      entry({ addonId: 'system-config', cap: 'bootstrap', scope: 'bootstrap' }),
      // a feature page also draws this one, and the addon is still listed
      entry({ addonId: 'device-history', cap: 'device-history' }),
    ])
    expect(ids).toEqual(['alpha', 'device-history', 'zeta'])
  })
})

describe('selectedAddonOf', () => {
  it('keeps a listed request, else the first addon, else null', () => {
    expect(selectedAddonOf('b', ['a', 'b'])).toBe('b')
    expect(selectedAddonOf('gone', ['a', 'b'])).toBe('a')
    expect(selectedAddonOf(null, ['a'])).toBe('a')
    expect(selectedAddonOf('a', [])).toBeNull()
  })
})
