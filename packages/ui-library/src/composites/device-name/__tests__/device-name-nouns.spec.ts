/** The noun dictionary is `vocab` catalog data (D1112): read through the real loader. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { clearFrameworkStore, installFrameworkCatalog } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { afterEach, describe, expect, it } from 'vitest'
import {
  activeShortNoun,
  DEVICE_ROLE_NOUNS,
  DEVICE_TYPE_NOUNS,
  deviceNameNouns,
  isDeviceNameStock,
  nounSpecFor,
  shortNounText,
} from '../device-name-nouns'

const italian = frameworkCatalogLookup('it')
const english = frameworkCatalogLookup('en')

describe('device noun catalog', () => {
  it('names every noun by identity under vocab:noun', () => {
    for (const spec of [...DEVICE_ROLE_NOUNS, ...DEVICE_TYPE_NOUNS]) {
      expect(spec.label.key).toMatch(/^vocab:noun\.(role|type)\.[A-Za-z]+$/)
      expect(spec.short.key).toBe(`${spec.label.key}.short`)
    }
  })

  it('reads the short noun in Italian and English', () => {
    expect(shortNounText(nounSpecFor(null, 'light'), italian)).toBe('Luce')
    expect(shortNounText(nounSpecFor(null, 'light'), english)).toBe('Light')
    expect(shortNounText(nounSpecFor('pir-sensor', 'sensor'), italian)).toBe('PIR')
  })

  it('matches stock words of either language', () => {
    expect(isDeviceNameStock('Luce', null, 'light')).toBe(true)
    expect(isDeviceNameStock('Light', null, 'light')).toBe(true)
    expect(isDeviceNameStock('Garage door', null, 'light')).toBe(false)
    expect(deviceNameNouns('it', italian).shortNoun(null, 'camera')).toBe('Telecamera')
  })
})

describe('stock words do not depend on the UI language', () => {
  afterEach(() => {
    clearFrameworkStore()
  })

  it('an Italian stock name is stock in an English UI with no catalog installed', () => {
    clearFrameworkStore()
    expect(isDeviceNameStock('Temperatura', 'temperature-sensor', 'sensor')).toBe(true)
    expect(deviceNameNouns('en').isStockPhrase('Temperatura', 'temperature-sensor', 'sensor')).toBe(
      true,
    )
  })

  it('an English stock name is stock in an Italian UI', () => {
    expect(
      deviceNameNouns('it', italian).isStockPhrase('Temperature', 'temperature-sensor', 'sensor'),
    ).toBe(true)
    expect(isDeviceNameStock('Temperature', 'temperature-sensor', 'sensor')).toBe(true)
  })
})

describe('the short noun follows the active language', () => {
  afterEach(() => {
    clearFrameworkStore()
    document.documentElement.lang = ''
  })

  it('is English after a switch back to English though the Italian catalog is still installed', () => {
    const file = path.resolve(process.cwd(), '../types/i18n/vocab/it.json')
    installFrameworkCatalog('vocab', 'it', JSON.parse(readFileSync(file, 'utf8')))
    const spec = nounSpecFor(null, 'light')
    document.documentElement.lang = 'it'
    expect(activeShortNoun(spec)).toBe('Luce')
    document.documentElement.lang = 'en'
    expect(activeShortNoun(spec)).toBe('Light')
  })
})
