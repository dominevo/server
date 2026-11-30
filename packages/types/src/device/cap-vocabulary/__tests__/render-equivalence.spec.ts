/**
 * What an operator reads is what they read BEFORE the vocabulary moved to the
 * `caps` / `vocab` catalogs (D1112). The fixture was captured from the code
 * before the move: for each case, every text the resolvers return, read in `en`
 * and in `it`, raw and with placeholders filled. The cases cover an action label
 * and phrase with arguments, an event trigger, an enum state value, a numeric
 * frame (above / below / changes by), a held-for frame, and a type / role
 * override. Italian is the catalog's, English the phrase's own.
 *
 * `render-before-catalog.json` is a one-time capture of those 13 cases from
 * before the move, not a golden file to keep refreshing. It goes, with this
 * spec, when the legacy inline dictionaries go (slices C/F/D).
 */
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceType } from '../../device-type.js'
import { actionsForDevice, triggersForDevice } from '../resolve.js'
import { vocabTextFor, type VocabEntryText } from '../vocab-text.js'
import fixtures from './fixtures/render-before-catalog.json' with { type: 'json' }

const VALUES = {
  device: 'Cam',
  threshold: '7',
  minutes: '3',
  quantity: 'X',
  plays: '2',
  value: 'V',
  trigger: 'T',
}
const READERS = {
  en: vocabTextFor('en', frameworkCatalogLookup('en')),
  it: vocabTextFor('it', frameworkCatalogLookup('it')),
}

function isText(v: unknown): v is VocabEntryText {
  return (
    v !== null &&
    typeof v === 'object' &&
    typeof Reflect.get(v, 'en') === 'string' &&
    typeof Reflect.get(v, 'key') === 'string'
  )
}

function rendered(v: unknown): unknown {
  if (isText(v)) {
    return {
      en: READERS.en.text(v),
      it: READERS.it.text(v),
      enR: READERS.en.render(v, VALUES),
      itR: READERS.it.render(v, VALUES),
    }
  }
  if (Array.isArray(v)) return v.map(rendered)
  if (v !== null && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, rendered(c)]))
  return v
}

function deviceTypeOf(name: string): DeviceType | undefined {
  return Object.values(DeviceType).find((t) => t === name)
}

describe('the catalog renders what the inline pairs rendered', () => {
  for (const [key, expected] of Object.entries(fixtures)) {
    it(key, () => {
      const [cap = '', type = '-', role = '-'] = key.split('|')
      const binding = {
        deviceId: 1,
        entries: [
          {
            capName: cap,
            kind: 'native' as const,
            providerAddonId: 'p',
            providerNodeId: 'hub',
            nativeAddonId: 'p',
          },
        ],
      }
      const deviceType = deviceTypeOf(type)
      const roleName = role === '-' ? null : role
      const actual = JSON.parse(
        JSON.stringify({
          a: rendered(actionsForDevice(binding, deviceType, roleName)),
          t: rendered(triggersForDevice([cap], deviceType, roleName)),
        }),
      )
      expect(actual).toEqual(expected)
    })
  }
})
