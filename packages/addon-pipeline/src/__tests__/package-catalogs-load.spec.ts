/**
 * The hub's texts of this package (`i18n/<lang>.json`), read by the loader the hub uses. It takes a flat
 * map of texts and ignores a whole file that is anything else, so one nested key costs every text.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CATALOG_LANGS } from '@dominevo/types'
import { readAddonCatalogFile } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { mediaSocketFields } from '../stream-broker/media-socket/settings.js'

const DIR = join(import.meta.dirname, '../../i18n')

describe('the catalogs of this package', () => {
  it('has a file for every language', () => {
    expect(readdirSync(DIR).toSorted()).toEqual(CATALOG_LANGS.map((l) => `${l}.json`).toSorted())
  })

  it.each(CATALOG_LANGS)('%s: is taken whole, and names every media socket setting', (lang) => {
    const read = readAddonCatalogFile(join(DIR, `${lang}.json`))
    if (!read.ok) throw new Error(read.reason)
    const keys = mediaSocketFields().flatMap((field) =>
      'labelKey' in field && 'descriptionKey' in field
        ? [field.labelKey, field.descriptionKey]
        : [],
    )
    expect(keys).toHaveLength(10)
    for (const key of ['pipeline:clusterSettings.s_live-ws.title', ...keys]) {
      expect(read.texts[String(key).replace(/^pipeline:/, '')], String(key)).toBeTruthy()
    }
  })
})
