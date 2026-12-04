import type { ListedAddonEventKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  addonEventKindOptions,
  matchesAddonEventSelection,
  parseAddonKindsParam,
} from '../addon-event-filter'

function declared(addonId: string, kind: string, en: string): ListedAddonEventKind {
  return {
    id: `${addonId}/${kind}`,
    addonId,
    kind,
    nodeId: 'hub',
    label: { key: `${addonId}.${kind}`, en },
    group: 'integrations',
    noise: false,
    payload: { type: 'object', properties: {} },
  }
}

describe('parseAddonKindsParam', () => {
  it('reads qualified kind ids and drops blanks', () => {
    expect(parseAddonKindsParam('a/x, b/y ,')).toEqual(['a/x', 'b/y'])
  })

  it('answers an empty list for an absent or empty parameter', () => {
    expect(parseAddonKindsParam(null)).toEqual([])
    expect(parseAddonKindsParam(' , ')).toEqual([])
  })
})

describe('addonEventKindOptions', () => {
  it('groups by addon, labelled from the declaration', () => {
    const options = addonEventKindOptions(
      [declared('series-scraper', 'new-episode', 'New episode'), declared('other', 'ping', 'Ping')],
      'en',
    )
    expect(options).toEqual([
      { value: 'other/ping', label: 'Ping', group: 'other' },
      { value: 'series-scraper/new-episode', label: 'New episode', group: 'series-scraper' },
    ])
  })
})

describe('addonEventKindOptions label language', () => {
  it('falls back to the declared English when the key has no catalog entry', () => {
    const [option] = addonEventKindOptions([declared('a', 'x', 'Declared English')], 'it')
    expect(option?.label).toBe('Declared English')
  })
})

describe('matchesAddonEventSelection', () => {
  const addonEvent = (addonId: string, kind: string) => ({
    category: 'addon.event',
    source: { type: 'addon', id: addonId, addonId },
    data: { kind },
  })

  it('keeps everything when nothing is selected', () => {
    expect(matchesAddonEventSelection(addonEvent('a', 'x'), [])).toBe(true)
  })

  it('keeps only the selected kinds of addon events', () => {
    expect(matchesAddonEventSelection(addonEvent('a', 'x'), ['a/x'])).toBe(true)
    expect(matchesAddonEventSelection(addonEvent('a', 'y'), ['a/x'])).toBe(false)
    expect(matchesAddonEventSelection(addonEvent('b', 'x'), ['a/x'])).toBe(false)
  })

  it('never hides an event of another category', () => {
    const other = { category: 'addon.started', source: { type: 'addon', id: 'a' }, data: {} }
    expect(matchesAddonEventSelection(other, ['a/x'])).toBe(true)
  })

  it('drops an addon event that carries no addon or kind once a selection is set', () => {
    const bare = { category: 'addon.event', source: { type: 'addon', id: '' }, data: {} }
    expect(matchesAddonEventSelection(bare, ['a/x'])).toBe(false)
  })
})
